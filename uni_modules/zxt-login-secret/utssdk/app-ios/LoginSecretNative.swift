import Foundation
import Security

enum LoginSecretNative {
    private static let item: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "zxt.remembered-login.v1",
        kSecAttrAccount as String: "credentials"
    ]

    static func read() -> String {
        var query = item
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return "" }
        return String(data: data, encoding: .utf8) ?? ""
    }

    static func write(_ secret: String) -> Bool {
        let data = Data(secret.utf8)
        var entry = item
        entry[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        entry[kSecValueData as String] = data
        let status = SecItemAdd(entry as CFDictionary, nil)
        if status == errSecDuplicateItem {
            let changes = [kSecValueData as String: data]
            return SecItemUpdate(item as CFDictionary, changes as CFDictionary) == errSecSuccess
        }
        return status == errSecSuccess
    }

    static func remove() -> Bool {
        let status = SecItemDelete(item as CFDictionary)
        return status == errSecSuccess || status == errSecItemNotFound
    }
}
