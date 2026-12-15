import ExpoModulesCore
import UIKit

public class WmindLibraryGlassModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WmindLibraryGlass")
    Function("isSupported") { !UIAccessibility.isReduceTransparencyEnabled }
    View(LibraryBackdropView.self) {
      Prop("mode") { (view: LibraryBackdropView, mode: String) in
        view.isHidden = mode != "header"
      }
      Prop("frameSignal") { (view: LibraryBackdropView, offset: Double) in
        view.setSampleOpacity(min(1, max(0, offset / 24)))
      }
    }
  }
}

final class LibraryBackdropView: ExpoView {
  private let material = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
  private let fade = UIView()
  private let gradient = CAGradientLayer()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    accessibilityElementsHidden = true
    gradient.colors = [UIColor.white.cgColor, UIColor.white.cgColor,
      UIColor.white.withAlphaComponent(0.5).cgColor, UIColor.clear.cgColor]
    gradient.locations = [0, 0.46, 0.74, 1]
    gradient.opacity = 0
    fade.layer.addSublayer(gradient)
    material.mask = fade
    addSubview(material)
  }

  func setSampleOpacity(_ value: Double) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    gradient.opacity = Float(value)
    CATransaction.commit()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    material.frame = bounds
    fade.frame = bounds
    gradient.frame = bounds
  }
}
