import Foundation
import UIKit

enum ExternalUrlNative {
    static func open(_ urlString: String, _ callback: @escaping (Bool) -> Void) {
        let trimmed = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let url = URL(string: trimmed) else {
            DispatchQueue.main.async { callback(false) }
            return
        }
        DispatchQueue.main.async {
            UIApplication.shared.open(url, options: [:]) { success in
                callback(success)
            }
        }
    }
}
