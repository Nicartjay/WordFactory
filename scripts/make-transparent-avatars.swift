import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let cardsDir = "/Users/nicartjay/Documents/CodePrj/Wordfactory/client/public/cards"
let outDir = "/Users/nicartjay/Documents/CodePrj/Wordfactory/client/public/avatars"
try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

let avatars: [(String, String)] = [
    ("arcanist", "018"),
    ("dragonlord", "081"),
    ("alchemist", "001"),
    ("chrono", "022"),
    ("mirage", "069"),
    ("shadow", "046"),
    ("phoenix", "025"),
    ("sovereign", "004"),
]

let size = 192
let cs = CGColorSpaceCreateDeviceRGB()

func roundedRectPath(_ rect: CGRect, radius: CGFloat) -> CGPath {
    CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
}

for (name, cardId) in avatars {
    let srcURL = URL(fileURLWithPath: "\(cardsDir)/\(cardId).jpg")
    let dstURL = URL(fileURLWithPath: "\(outDir)/\(name).png")
    guard let src = CGImageSourceCreateWithURL(srcURL as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { continue }

    guard let ctx = CGContext(
        data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: size * 4,
        space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { continue }

    ctx.clear(CGRect(x: 0, y: 0, width: size, height: size))
    ctx.interpolationQuality = .high

    // Curved-square beveled cube portrait (transparent outer corners!)
    let outer = CGRect(x: 8, y: 8, width: CGFloat(size) - 16, height: CGFloat(size) - 16)
    let inner = outer.insetBy(dx: 7, dy: 7)

    // Subtle lower cube lip shadow for tactile 3D tile depth
    let lipRect = CGRect(x: 8, y: 3, width: CGFloat(size) - 16, height: CGFloat(size) - 16)
    ctx.addPath(roundedRectPath(lipRect, radius: 30))
    ctx.setFillColor(CGColor(red: 0.16, green: 0.10, blue: 0.05, alpha: 0.85))
    ctx.fillPath()

    // Clip portrait inside curved square cube face
    ctx.saveGState()
    ctx.addPath(roundedRectPath(inner, radius: 22))
    ctx.clip()
    ctx.draw(img, in: inner)
    ctx.restoreGState()

    // Antique hammered gold cube frame bezel
    ctx.addPath(roundedRectPath(outer, radius: 28))
    ctx.setStrokeColor(CGColor(red: 0.22, green: 0.14, blue: 0.07, alpha: 0.96))
    ctx.setLineWidth(9)
    ctx.strokePath()

    ctx.addPath(roundedRectPath(outer.insetBy(dx: 1.5, dy: 1.5), radius: 26.5))
    ctx.setStrokeColor(CGColor(red: 0.86, green: 0.68, blue: 0.30, alpha: 1.0))
    ctx.setLineWidth(5.5)
    ctx.strokePath()

    ctx.addPath(roundedRectPath(outer.insetBy(dx: 4.5, dy: 4.5), radius: 23.5))
    ctx.setStrokeColor(CGColor(red: 0.99, green: 0.92, blue: 0.70, alpha: 0.78))
    ctx.setLineWidth(1.8)
    ctx.strokePath()

    if let outImg = ctx.makeImage(),
       let dest = CGImageDestinationCreateWithURL(dstURL as CFURL, UTType.png.identifier as CFString, 1, nil) {
        CGImageDestinationAddImage(dest, outImg, nil)
        CGImageDestinationFinalize(dest)
        print("Created cube PNG avatar: \(name).png")
    }
}
