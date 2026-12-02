import UIKit
import Capacitor

class WineForestViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(GoogleDriveAuthPlugin())
        configureWebViewZoomLock()
        registerZoomResetObservers()
    }

    override open func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        resetWebViewZoomIfNeeded()
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    private func configureWebViewZoomLock() {
        guard let scrollView = webView?.scrollView else { return }
        scrollView.minimumZoomScale = 1.0
        scrollView.maximumZoomScale = 1.0
        scrollView.bouncesZoom = false
        scrollView.pinchGestureRecognizer?.isEnabled = false
    }

    private func registerZoomResetObservers() {
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleZoomResetNotification),
            name: UIResponder.keyboardDidHideNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleZoomResetNotification),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )
    }

    @objc private func handleZoomResetNotification() {
        resetWebViewZoomIfNeeded()
    }

    private func resetWebViewZoomIfNeeded() {
        DispatchQueue.main.async { [weak self] in
            guard let scrollView = self?.webView?.scrollView else { return }
            scrollView.minimumZoomScale = 1.0
            scrollView.maximumZoomScale = 1.0
            scrollView.bouncesZoom = false
            scrollView.pinchGestureRecognizer?.isEnabled = false
            if abs(scrollView.zoomScale - 1.0) > 0.001 {
                scrollView.setZoomScale(1.0, animated: false)
            }
            if abs(scrollView.contentOffset.x) > 0.5 {
                scrollView.setContentOffset(
                    CGPoint(x: 0, y: max(0, scrollView.contentOffset.y)),
                    animated: false
                )
            }
        }
    }
}
