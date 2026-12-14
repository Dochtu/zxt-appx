import Foundation
import CoreNFC

enum NfcNative {
    static func getStatus() -> String {
        if #available(iOS 13.0, *) {
            let available = NFCNDEFReaderSession.readingAvailable
            return NfcJsonHelper.statusJson(
                supported: available,
                enabled: available,
                canWrite: available,
                reason: available ? "" : "当前设备不支持 NFC 读取"
            )
        }
        return NfcJsonHelper.statusJson(
            supported: false,
            enabled: false,
            canWrite: false,
            reason: "需要 iOS 13.0 及以上系统"
        )
    }

    static func openSettings() -> Bool {
        return false
    }

    static func setForegroundGuard(_ enabled: Bool) -> Bool {
        return false
    }

    static func startRead(_ alertMessage: String, _ callback: @escaping (String) -> Void) {
        if #available(iOS 13.0, *) {
            NfcSessionManager.shared.startRead(alertMessage: alertMessage, callback: callback)
        } else {
            DispatchQueue.main.async {
                callback(NfcJsonHelper.resultJson(
                    ok: false,
                    text: "",
                    uid: "",
                    verified: false,
                    locked: false,
                    code: "UNSUPPORTED",
                    message: "需要 iOS 13.0 及以上系统"
                ))
            }
        }
    }

    static func startWrite(
        _ text: String,
        _ lockReadOnly: Bool,
        _ alertMessage: String,
        _ callback: @escaping (String) -> Void
    ) {
        if #available(iOS 13.0, *) {
            NfcSessionManager.shared.startWrite(
                text: text,
                lockReadOnly: lockReadOnly,
                alertMessage: alertMessage,
                callback: callback
            )
        } else {
            DispatchQueue.main.async {
                callback(NfcJsonHelper.resultJson(
                    ok: false,
                    text: "",
                    uid: "",
                    verified: false,
                    locked: false,
                    code: "UNSUPPORTED",
                    message: "需要 iOS 13.0 及以上系统"
                ))
            }
        }
    }

    static func stopSession() {
        if #available(iOS 13.0, *) {
            NfcSessionManager.shared.stopSession()
        }
    }
}

private enum NfcJsonHelper {
    static func statusJson(supported: Bool, enabled: Bool, canWrite: Bool, reason: String) -> String {
        let dict: [String: Any] = [
            "supported": supported,
            "enabled": enabled,
            "canWrite": canWrite,
            "platform": "ios",
            "reason": reason
        ]
        return serialize(dict)
    }

    static func resultJson(
        ok: Bool,
        text: String,
        uid: String,
        verified: Bool,
        locked: Bool,
        code: String,
        message: String
    ) -> String {
        let dict: [String: Any] = [
            "ok": ok,
            "text": text,
            "uid": uid,
            "verified": verified,
            "locked": locked,
            "code": code,
            "message": message
        ]
        return serialize(dict)
    }

    private static func serialize(_ dict: [String: Any]) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
              let str = String(data: data, encoding: .utf8) else {
            return "{\"ok\":false,\"code\":\"ERROR\",\"message\":\"JSON 序列化失败\"}"
        }
        return str
    }
}

@available(iOS 13.0, *)
private final class NfcSessionManager: NSObject, NFCNDEFReaderSessionDelegate {
    static let shared = NfcSessionManager()

    private let syncQueue = DispatchQueue(label: "uts.sdk.modules.zxtNfc.session")
    private var session: NFCNDEFReaderSession?
    private var callback: ((String) -> Void)?
    private var hasCompleted = false
    private var isWriteMode = false
    private var writeText = ""
    private var lockReadOnly = false

    func startRead(alertMessage: String, callback: @escaping (String) -> Void) {
        start(
            isWrite: false,
            text: "",
            lockReadOnly: false,
            alertMessage: alertMessage.isEmpty ? "请将手机顶部靠近检查点 NFC 贴纸" : alertMessage,
            callback: callback
        )
    }

    func startWrite(
        text: String,
        lockReadOnly: Bool,
        alertMessage: String,
        callback: @escaping (String) -> Void
    ) {
        if text.isEmpty {
            DispatchQueue.main.async {
                callback(NfcJsonHelper.resultJson(
                    ok: false,
                    text: "",
                    uid: "",
                    verified: false,
                    locked: false,
                    code: "ERROR",
                    message: "写入内容不能为空"
                ))
            }
            return
        }
        start(
            isWrite: true,
            text: text,
            lockReadOnly: lockReadOnly,
            alertMessage: alertMessage.isEmpty ? "请将手机顶部贴近空白 NFC 贴纸" : alertMessage,
            callback: callback
        )
    }

    func stopSession() {
        syncQueue.async {
            self.finishCurrentSession(
                json: NfcJsonHelper.resultJson(
                    ok: false,
                    text: "",
                    uid: "",
                    verified: false,
                    locked: false,
                    code: "CANCELLED",
                    message: "已取消 NFC 感应"
                ),
                invalidateMessage: nil
            )
        }
    }

    private func start(
        isWrite: Bool,
        text: String,
        lockReadOnly: Bool,
        alertMessage: String,
        callback: @escaping (String) -> Void
    ) {
        guard NFCNDEFReaderSession.readingAvailable else {
            DispatchQueue.main.async {
                callback(NfcJsonHelper.resultJson(
                    ok: false,
                    text: "",
                    uid: "",
                    verified: false,
                    locked: false,
                    code: "UNSUPPORTED",
                    message: "当前设备不支持 NFC"
                ))
            }
            return
        }

        syncQueue.async {
            self.finishCurrentSession(
                json: NfcJsonHelper.resultJson(
                    ok: false,
                    text: "",
                    uid: "",
                    verified: false,
                    locked: false,
                    code: "CANCELLED",
                    message: "已取消上一次 NFC 感应"
                ),
                invalidateMessage: nil
            )

            self.isWriteMode = isWrite
            self.writeText = text
            self.lockReadOnly = lockReadOnly
            self.callback = callback
            self.hasCompleted = false

            let newSession = NFCNDEFReaderSession(delegate: self, queue: nil, invalidateAfterFirstRead: false)
            newSession.alertMessage = alertMessage
            self.session = newSession
            newSession.begin()
        }
    }

    func readerSessionDidBecomeActive(_ session: NFCNDEFReaderSession) {
        // CoreNFC 会话激活回调
    }

    func readerSession(_ session: NFCNDEFReaderSession, didDetectNDEFs messages: [NFCNDEFMessage]) {
        syncQueue.async {
            guard self.session === session, !self.isWriteMode else { return }
            let text = self.extractText(from: messages).trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty {
                session.invalidate(errorMessage: "NFC 标签内容为空")
                self.markCompleted(
                    NfcJsonHelper.resultJson(
                        ok: false,
                        text: "",
                        uid: "",
                        verified: false,
                        locked: false,
                        code: "EMPTY",
                        message: "未读取到有效的 NFC 文本"
                    )
                )
            } else {
                session.alertMessage = "读取成功"
                session.invalidate()
                self.markCompleted(
                    NfcJsonHelper.resultJson(
                        ok: true,
                        text: text,
                        uid: "",
                        verified: false,
                        locked: false,
                        code: "OK",
                        message: ""
                    )
                )
            }
        }
    }

    func readerSession(_ session: NFCNDEFReaderSession, didDetect tags: [NFCNDEFTag]) {
        guard let firstTag = tags.first else {
            session.invalidate(errorMessage: "未检测到可用 NFC 标签")
            return
        }

        if tags.count > 1 {
            session.alertMessage = "检测到多张贴纸，请只保留一张靠近"
            session.restartPolling()
            return
        }

        session.connect(to: firstTag) { connectError in
            if let connectError = connectError {
                session.invalidate(errorMessage: "连接 NFC 标签失败，请重试")
                self.syncQueue.async {
                    guard self.session === session else { return }
                    self.markCompleted(
                        NfcJsonHelper.resultJson(
                            ok: false,
                            text: "",
                            uid: "",
                            verified: false,
                            locked: false,
                            code: "ERROR",
                            message: connectError.localizedDescription
                        )
                    )
                }
                return
            }

            firstTag.queryNDEFStatus { status, capacity, statusError in
                if let statusError = statusError {
                    session.invalidate(errorMessage: "读取标签状态失败")
                    self.syncQueue.async {
                        guard self.session === session else { return }
                        self.markCompleted(
                            NfcJsonHelper.resultJson(
                                ok: false,
                                text: "",
                                uid: "",
                                verified: false,
                                locked: false,
                                code: "ERROR",
                                message: statusError.localizedDescription
                            )
                        )
                    }
                    return
                }

                self.syncQueue.async {
                    guard self.session === session else { return }
                    if self.isWriteMode {
                        self.performWrite(
                            session: session,
                            tag: firstTag,
                            status: status,
                            capacity: capacity
                        )
                    } else {
                        self.performRead(session: session, tag: firstTag, status: status)
                    }
                }
            }
        }
    }

    func readerSession(_ session: NFCNDEFReaderSession, didInvalidateWithError error: Error) {
        syncQueue.async {
            guard self.session === session else { return }
            self.session = nil
            if self.hasCompleted {
                self.callback = nil
                return
            }

            let nsError = error as NSError
            let code: String
            let message: String
            if let readerError = error as? NFCReaderError,
               readerError.code == .readerSessionInvalidationErrorUserCanceled ||
               readerError.code == .readerSessionInvalidationErrorSessionTimeout {
                code = "CANCELLED"
                message = "已取消 NFC 感应"
            } else if nsError.code == 200 || nsError.code == 201 {
                code = "CANCELLED"
                message = "已取消 NFC 感应"
            } else {
                code = "ERROR"
                message = error.localizedDescription
            }

            self.markCompleted(
                NfcJsonHelper.resultJson(
                    ok: false,
                    text: "",
                    uid: "",
                    verified: false,
                    locked: false,
                    code: code,
                    message: message
                )
            )
        }
    }

    private func performRead(session: NFCNDEFReaderSession, tag: NFCNDEFTag, status: NFCNDEFStatus) {
        if status == .notSupported {
            session.invalidate(errorMessage: "该标签未格式化或不支持 NDEF")
            markCompleted(
                NfcJsonHelper.resultJson(
                    ok: false,
                    text: "",
                    uid: "",
                    verified: false,
                    locked: false,
                    code: "UNREADABLE",
                    message: "该标签不支持 NDEF 格式"
                )
            )
            return
        }

        tag.readNDEF { message, readError in
            self.syncQueue.async {
                guard self.session === session else { return }
                if let readError = readError {
                    session.invalidate(errorMessage: "读取 NFC 标签失败")
                    self.markCompleted(
                        NfcJsonHelper.resultJson(
                            ok: false,
                            text: "",
                            uid: "",
                            verified: false,
                            locked: false,
                            code: "UNREADABLE",
                            message: readError.localizedDescription
                        )
                    )
                    return
                }

                let text = message.map { self.extractText(from: [$0]) }?
                    .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                if text.isEmpty {
                    session.invalidate(errorMessage: "NFC 标签内容为空")
                    self.markCompleted(
                        NfcJsonHelper.resultJson(
                            ok: false,
                            text: "",
                            uid: "",
                            verified: false,
                            locked: false,
                            code: "EMPTY",
                            message: "该 NFC 标签内容为空"
                        )
                    )
                } else {
                    session.alertMessage = "读取成功"
                    session.invalidate()
                    self.markCompleted(
                        NfcJsonHelper.resultJson(
                            ok: true,
                            text: text,
                            uid: "",
                            verified: false,
                            locked: false,
                            code: "OK",
                            message: ""
                        )
                    )
                }
            }
        }
    }

    private func performWrite(
        session: NFCNDEFReaderSession,
        tag: NFCNDEFTag,
        status: NFCNDEFStatus,
        capacity: Int
    ) {
        if status == .notSupported {
            session.invalidate(errorMessage: "标签未初始化 NDEF，请更换预格式化贴纸")
            markCompleted(
                NfcJsonHelper.resultJson(
                    ok: false,
                    text: "",
                    uid: "",
                    verified: false,
                    locked: false,
                    code: "NOT_NDEF",
                    message: "该标签不支持 NDEF 写入（请确认已出厂预格式化）"
                )
            )
            return
        }
        if status == .readOnly {
            session.invalidate(errorMessage: "该标签为只读状态，无法写入")
            markCompleted(
                NfcJsonHelper.resultJson(
                    ok: false,
                    text: "",
                    uid: "",
                    verified: false,
                    locked: true,
                    code: "READ_ONLY",
                    message: "该 NFC 标签已锁定为只读，无法改写"
                )
            )
            return
        }

        guard let typeData = "application/vnd.zxt.cp".data(using: .utf8),
              let bodyData = writeText.data(using: .utf8) else {
            session.invalidate(errorMessage: "构造 NDEF 数据失败")
            markCompleted(
                NfcJsonHelper.resultJson(
                    ok: false,
                    text: "",
                    uid: "",
                    verified: false,
                    locked: false,
                    code: "ERROR",
                    message: "构造 NDEF 数据失败"
                )
            )
            return
        }
        let payload = NFCNDEFPayload(format: .media, type: typeData, identifier: Data(), payload: bodyData)

        let message = NFCNDEFMessage(records: [payload])
        if capacity > 0 && message.length > capacity {
            session.invalidate(errorMessage: "标签容量不足")
            markCompleted(
                NfcJsonHelper.resultJson(
                    ok: false,
                    text: "",
                    uid: "",
                    verified: false,
                    locked: false,
                    code: "TOO_LARGE",
                    message: "标签容量不足（需要 \(message.length) 字节，可用 \(capacity) 字节）"
                )
            )
            return
        }

        let expected = writeText.trimmingCharacters(in: .whitespacesAndNewlines)
        let shouldLock = lockReadOnly

        tag.writeNDEF(message) { writeError in
            if let writeError = writeError {
                session.invalidate(errorMessage: "写入失败，请重新贴紧标签")
                self.syncQueue.async {
                    guard self.session === session else { return }
                    self.markCompleted(
                        NfcJsonHelper.resultJson(
                            ok: false,
                            text: "",
                            uid: "",
                            verified: false,
                            locked: false,
                            code: "ERROR",
                            message: writeError.localizedDescription
                        )
                    )
                }
                return
            }

            // 写入后立即回读校验
            tag.readNDEF { readBackMessage, readError in
                if readError != nil {
                    session.invalidate(errorMessage: "写入后回读校验失败")
                    self.syncQueue.async {
                        guard self.session === session else { return }
                        self.markCompleted(
                            NfcJsonHelper.resultJson(
                                ok: false,
                                text: "",
                                uid: "",
                                verified: false,
                                locked: false,
                                code: "VERIFY_FAILED",
                                message: "写入后回读校验失败，请重试"
                            )
                        )
                    }
                    return
                }

                let readBackText = readBackMessage.map { self.extractText(from: [$0]) }?
                    .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

                if readBackText != expected {
                    session.invalidate(errorMessage: "回读校验内容不一致")
                    self.syncQueue.async {
                        guard self.session === session else { return }
                        self.markCompleted(
                            NfcJsonHelper.resultJson(
                                ok: false,
                                text: readBackText,
                                uid: "",
                                verified: false,
                                locked: false,
                                code: "VERIFY_FAILED",
                                message: "写入后回读校验不一致，请重新贴紧标签写入"
                            )
                        )
                    }
                    return
                }

                if shouldLock {
                    tag.writeLock { lockError in
                        self.syncQueue.async {
                            guard self.session === session else { return }
                            let locked = lockError == nil
                            session.alertMessage = locked ? "写入并锁定成功" : "写入成功（锁定失败）"
                            session.invalidate()
                            self.markCompleted(
                                NfcJsonHelper.resultJson(
                                    ok: true,
                                    text: expected,
                                    uid: "",
                                    verified: true,
                                    locked: locked,
                                    code: "OK",
                                    message: locked ? "" : "写入成功，但只读锁定未完成"
                                )
                            )
                        }
                    }
                } else {
                    self.syncQueue.async {
                        guard self.session === session else { return }
                        session.alertMessage = "写入并校验成功"
                        session.invalidate()
                        self.markCompleted(
                            NfcJsonHelper.resultJson(
                                ok: true,
                                text: expected,
                                uid: "",
                                verified: true,
                                locked: false,
                                code: "OK",
                                message: ""
                            )
                        )
                    }
                }
            }
        }
    }

    private func extractText(from messages: [NFCNDEFMessage]) -> String {
        for message in messages {
            for payload in message.records {
                if payload.typeNameFormat == .media,
                   let text = String(data: payload.payload, encoding: .utf8),
                   !text.isEmpty {
                    return text
                }
                let (text, _) = payload.wellKnownTypeTextPayload()
                if let text = text, !text.isEmpty {
                    return text
                }
                if let uri = payload.wellKnownTypeURIPayload()?.absoluteString, !uri.isEmpty {
                    return uri
                }
                if !payload.payload.isEmpty, let raw = String(data: payload.payload, encoding: .utf8), !raw.isEmpty {
                    return raw
                }
            }
        }
        return ""
    }

    private func finishCurrentSession(json: String, invalidateMessage: String?) {
        if let active = session {
            session = nil
            if let invalidateMessage = invalidateMessage {
                active.invalidate(errorMessage: invalidateMessage)
            } else {
                active.invalidate()
            }
        }
        if !hasCompleted, callback != nil {
            markCompleted(json)
        }
    }

    private func markCompleted(_ json: String) {
        hasCompleted = true
        let cb = callback
        callback = nil
        session = nil
        if let cb = cb {
            DispatchQueue.main.async {
                cb(json)
            }
        }
    }
}
