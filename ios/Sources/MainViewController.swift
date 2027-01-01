import UIKit
import WebKit
import PencilKit

/// 정유사패스 iPad 앱
/// - 문제은행 웹앱(GitHub Pages)을 그대로 띄움 → 웹에서 고친 기능이 앱에도 바로 반영
/// - 오른쪽 판서장만 애플 PencilKit 으로 그림 (다산패스와 같은 필기 엔진)
/// - 웹(board.js)이 판서장 위치와 문제 키를 알려 주면, 그 자리에 PKCanvasView 를 겹쳐 올림
final class MainViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, PKCanvasViewDelegate {

    static let startURL = URL(string: "https://wxwyfd-collab.github.io/wmh-quiz/hub/")!

    private var web: WKWebView!
    private let canvas = PKCanvasView()
    private let picker = PKToolPicker()

    private var key: String?
    private var shown = false
    private var covered = false
    private var loading = false
    private var saveWork: DispatchWorkItem?

    // MARK: - 화면 구성

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white
        overrideUserInterfaceStyle = .light

        let uc = WKUserContentController()
        uc.add(WeakHandler(self), name: "board")
        let cfg = WKWebViewConfiguration()
        cfg.userContentController = uc
        cfg.allowsInlineMediaPlayback = true
        cfg.websiteDataStore = .default()

        web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 0.953, green: 0.961, blue: 0.973, alpha: 1)
        if #available(iOS 16.4, *) { web.isInspectable = true }
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        let g = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: g.topAnchor),
            web.bottomAnchor.constraint(equalTo: g.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: g.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: g.trailingAnchor),
        ])

        // 판서장 캔버스: 투명해서 웹의 모눈 배경이 그대로 보임
        canvas.backgroundColor = .clear
        canvas.isOpaque = false
        canvas.drawingPolicy = .pencilOnly          // 손바닥·손가락은 무시
        canvas.overrideUserInterfaceStyle = .light  // 다크모드에서 잉크 색 뒤집힘 방지
        canvas.isScrollEnabled = false
        canvas.delegate = self
        canvas.isHidden = true
        canvas.tool = PKInkingTool(.pen, color: .black, width: 3)
        web.addSubview(canvas)

        picker.overrideUserInterfaceStyle = .light
        picker.addObserver(canvas)

        NotificationCenter.default.addObserver(self, selector: #selector(saveNowObjc),
                                               name: UIApplication.willResignActiveNotification, object: nil)
        web.load(URLRequest(url: Self.startURL))
    }

    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { .bottom }

    // MARK: - 웹 → 앱 메시지

    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let d = message.body as? [String: Any], let t = d["t"] as? String else { return }
        switch t {
        case "show":
            let k = d["key"] as? String ?? ""
            if k != key { saveNow(); key = k; loadDrawing() }
            setRect(d)
            canvas.drawingPolicy = (d["finger"] as? Bool ?? false) ? .anyInput : .pencilOnly
            shown = true
            update()
        case "rect":
            setRect(d)
        case "hide":
            saveNow(); shown = false; key = nil
            update()
        case "cover":
            covered = d["on"] as? Bool ?? false
            update()
        case "finger":
            canvas.drawingPolicy = (d["on"] as? Bool ?? false) ? .anyInput : .pencilOnly
        case "clear":
            guard !canvas.drawing.strokes.isEmpty else { return }
            let old = canvas.drawing
            canvas.undoManager?.registerUndo(withTarget: canvas) { $0.drawing = old }
            canvas.drawing = PKDrawing()
            scheduleSave()
        case "del":
            for k in d["keys"] as? [String] ?? [] {
                try? FileManager.default.removeItem(at: fileURL(k))
                if k == key { loading = true; canvas.drawing = PKDrawing(); loading = false }
            }
        default:
            break
        }
    }

    private func num(_ v: Any?) -> CGFloat {
        if let n = v as? NSNumber { return CGFloat(truncating: n) }
        return 0
    }

    private func setRect(_ d: [String: Any]) {
        let r = CGRect(x: num(d["x"]), y: num(d["y"]), width: num(d["w"]), height: num(d["h"]))
        if r.width > 0 && r.height > 0 { canvas.frame = r }
    }

    private func update() {
        let visible = shown && !covered
        canvas.isHidden = !visible
        if visible {
            web.bringSubviewToFront(canvas)
            picker.setVisible(true, forFirstResponder: canvas)
            canvas.becomeFirstResponder()
        } else {
            picker.setVisible(false, forFirstResponder: canvas)
            canvas.resignFirstResponder()
        }
    }

    // MARK: - 저장 (문제·모드마다 파일 하나)

    private func fileURL(_ k: String) -> URL {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("boards", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let name = Data(k.utf8).base64EncodedString()
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "=", with: "")
        return dir.appendingPathComponent(name + ".drawing")
    }

    private func loadDrawing() {
        loading = true
        if let k = key, let data = try? Data(contentsOf: fileURL(k)), let dr = try? PKDrawing(data: data) {
            canvas.drawing = dr
        } else {
            canvas.drawing = PKDrawing()
        }
        canvas.undoManager?.removeAllActions()
        loading = false
    }

    func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
        if !loading { scheduleSave() }
    }

    private func scheduleSave() {
        saveWork?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.saveNow() }
        saveWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: w)
    }

    @objc private func saveNowObjc() { saveNow() }

    private func saveNow() {
        saveWork?.cancel(); saveWork = nil
        guard let k = key else { return }
        let url = fileURL(k)
        let has = !canvas.drawing.strokes.isEmpty
        if has { try? canvas.drawing.dataRepresentation().write(to: url, options: .atomic) }
        else { try? FileManager.default.removeItem(at: url) }
        // 웹에 "이 문제에 판서 있음" 표시 (새로풀기 때 지울지 묻는 용도)
        if let j = try? JSONSerialization.data(withJSONObject: [k]), var s = String(data: j, encoding: .utf8) {
            s.removeFirst(); s.removeLast()
            web.evaluateJavaScript("window.BOARD_NATIVE_MARK&&BOARD_NATIVE_MARK(\(s),\(has))")
        }
    }

    // MARK: - 웹 페이지 이동

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        saveNow(); shown = false; covered = false; key = nil
        update()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let html = """
        <html><head><meta name=viewport content="width=device-width,initial-scale=1"></head>
        <body style="font-family:-apple-system;display:flex;align-items:center;justify-content:center;height:90vh;background:#f3f5f8;color:#14181f;text-align:center">
        <div><h2>인터넷 연결을 확인해 주세요</h2><p style="color:#5f6b7a">와이파이가 켜져 있으면 아래 버튼을 눌러요</p>
        <a href="\(Self.startURL.absoluteString)" style="display:inline-block;margin-top:12px;padding:14px 28px;border-radius:14px;background:#1f7bf2;color:#fff;text-decoration:none;font-weight:700">다시 시도</a></div></body></html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    // 새 창 링크는 같은 화면에서 열기
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = navigationAction.request.url { webView.load(URLRequest(url: u)) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }
}

/// WKUserContentController 가 핸들러를 강하게 잡아서 생기는 순환 참조 방지
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ t: WKScriptMessageHandler) { target = t }
    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(uc, didReceive: message)
    }
}
