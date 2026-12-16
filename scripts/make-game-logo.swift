import Foundation
import CoreGraphics
import CoreText
import ImageIO
import UniformTypeIdentifiers

let cardsDir = "/Users/nicartjay/Documents/CodePrj/Wordfactory/client/public/cards"
let outPath = "/Users/nicartjay/Documents/CodePrj/Wordfactory/client/public/logo.png"

let W = 1280
let H = 440
let cs = CGColorSpaceCreateDeviceRGB()

guard let ctx = CGContext(
    data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W * 4,
    space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else { exit(1) }

ctx.clear(CGRect(x: 0, y: 0, width: W, height: H))
ctx.interpolationQuality = .high
ctx.setAllowsAntialiasing(true)
ctx.setShouldAntialias(true)

func roundedRect(_ rect: CGRect, r: CGFloat) -> CGPath {
    CGPath(roundedRect: rect, cornerWidth: r, cornerHeight: r, transform: nil)
}

// 1. Central hand-inked celestial astrolabe medallion crest (sourced from our #100 painting!)
if let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: "\(cardsDir)/100.jpg") as CFURL, nil),
   let astrolabe = CGImageSourceCreateImageAtIndex(src, 0, nil) {
    let crestSize: CGFloat = 172
    let crestRect = CGRect(x: CGFloat(W) / 2 - crestSize / 2, y: 244, width: crestSize, height: crestSize)

    // Drop shadow behind medallion
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -5), blur: 16, color: CGColor(red: 0.14, green: 0.09, blue: 0.05, alpha: 0.45))
    ctx.setFillColor(CGColor(red: 0.22, green: 0.15, blue: 0.08, alpha: 1.0))
    ctx.fillEllipse(in: crestRect.insetBy(dx: -5, dy: -5))
    ctx.restoreGState()

    // Clipped astrolabe painting inside octagonal/circular antique seal
    ctx.saveGState()
    ctx.addEllipse(in: crestRect)
    ctx.clip()
    ctx.draw(astrolabe, in: crestRect)
    ctx.restoreGState()

    // Double hammered gold rim
    ctx.setStrokeColor(CGColor(red: 0.20, green: 0.13, blue: 0.06, alpha: 0.96))
    ctx.setLineWidth(10)
    ctx.strokeEllipse(in: crestRect)
    ctx.setStrokeColor(CGColor(red: 0.86, green: 0.68, blue: 0.28, alpha: 1.0))
    ctx.setLineWidth(5.5)
    ctx.strokeEllipse(in: crestRect)
    ctx.setStrokeColor(CGColor(red: 0.99, green: 0.92, blue: 0.72, alpha: 0.85))
    ctx.setLineWidth(1.6)
    ctx.strokeEllipse(in: crestRect.insetBy(dx: 3.5, dy: 3.5))
}

// 2. Decorative flanking brass wing filigree bars behind the crest
ctx.saveGState()
ctx.setStrokeColor(CGColor(red: 0.78, green: 0.58, blue: 0.22, alpha: 0.92))
ctx.setLineWidth(4.0)
ctx.setLineCap(.round)
for side in [-1.0, 1.0] {
    let sx = CGFloat(W) / 2 + CGFloat(side) * 98
    let ex = CGFloat(W) / 2 + CGFloat(side) * 415
    ctx.move(to: CGPoint(x: sx, y: 318))
    ctx.addLine(to: CGPoint(x: ex, y: 318))
    ctx.move(to: CGPoint(x: sx + CGFloat(side) * 20, y: 304))
    ctx.addLine(to: CGPoint(x: ex - CGFloat(side) * 58, y: 304))
}
ctx.strokePath()
ctx.setFillColor(CGColor(red: 0.85, green: 0.66, blue: 0.26, alpha: 1.0))
for side in [-1.0, 1.0] {
    let ex = CGFloat(W) / 2 + CGFloat(side) * 415
    let tip = CGPoint(x: ex + CGFloat(side) * 14, y: 318)
    let dm = CGMutablePath()
    dm.move(to: CGPoint(x: tip.x, y: tip.y + 8))
    dm.addLine(to: CGPoint(x: tip.x + 8, y: tip.y))
    dm.addLine(to: CGPoint(x: tip.x, y: tip.y - 8))
    dm.addLine(to: CGPoint(x: tip.x - 8, y: tip.y))
    dm.closeSubpath()
    ctx.addPath(dm)
    ctx.fillPath()
}
ctx.restoreGState()

// 3. Sculpted 3D Beveled Ivory Dice Tiles spelling "ARCANE" locking tightly above the walnut plaque!
let topLetters = ["A", "R", "C", "A", "N", "E"]
let tileSize: CGFloat = 70
let tileGap: CGFloat = 14
let totalRowW = CGFloat(topLetters.count) * tileSize + CGFloat(topLetters.count - 1) * tileGap
let startX = (CGFloat(W) - totalRowW) / 2

let diceFont = CTFontCreateWithName("Didot-Bold" as CFString, 43, nil)
let serifMainFont = CTFontCreateWithName("Didot-Bold" as CFString, 84, nil)

for (i, ch) in topLetters.enumerated() {
    let tx = startX + CGFloat(i) * (tileSize + tileGap)
    let ty: CGFloat = 204
    let r = CGRect(x: tx, y: ty, width: tileSize, height: tileSize)

    // 3D mahogany-bronze die underside thickness
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -5), blur: 10, color: CGColor(red: 0.12, green: 0.08, blue: 0.04, alpha: 0.48))
    let baseRect = CGRect(x: tx, y: ty - 7, width: tileSize, height: tileSize)
    ctx.addPath(roundedRect(baseRect, r: 14))
    ctx.setFillColor(CGColor(red: 0.27, green: 0.18, blue: 0.11, alpha: 1.0))
    ctx.fillPath()
    ctx.restoreGState()

    // Ivory ceramic cube face
    ctx.saveGState()
    ctx.addPath(roundedRect(r, r: 14))
    ctx.clip()
    let bgColors = [
        CGColor(red: 1.00, green: 0.99, blue: 0.95, alpha: 1.0),
        CGColor(red: 0.93, green: 0.88, blue: 0.78, alpha: 1.0),
    ] as CFArray
    if let g = CGGradient(colorsSpace: cs, colors: bgColors, locations: [0, 1]) {
        ctx.drawLinearGradient(g, start: CGPoint(x: tx, y: ty + tileSize), end: CGPoint(x: tx, y: ty), options: [])
    }
    ctx.restoreGState()

    // Crisp gold-bronze bevel border (highlight first & last tiles in antique gold!)
    let isGoldTile = (i == 0 || i == 5)
    ctx.addPath(roundedRect(r.insetBy(dx: 1.5, dy: 1.5), r: 13))
    ctx.setStrokeColor(
        isGoldTile
            ? CGColor(red: 0.84, green: 0.60, blue: 0.14, alpha: 1.0)
            : CGColor(red: 0.74, green: 0.64, blue: 0.48, alpha: 1.0)
    )
    ctx.setLineWidth(isGoldTile ? 4.0 : 2.6)
    ctx.strokePath()

    // Subtle circular ceramic indent
    ctx.setStrokeColor(CGColor(red: 0.78, green: 0.70, blue: 0.56, alpha: 0.5))
    ctx.setLineWidth(1.5)
    ctx.strokeEllipse(in: r.insetBy(dx: 10, dy: 10))

    // Engraved dark bronze letter
    let attrs = [
        kCTFontAttributeName as NSAttributedString.Key: diceFont,
        kCTForegroundColorAttributeName as NSAttributedString.Key: CGColor(red: 0.15, green: 0.11, blue: 0.08, alpha: 1.0),
    ] as [NSAttributedString.Key: Any]
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: ch, attributes: attrs))
    let bounds = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
    let lx = r.midX - bounds.width / 2 - bounds.origin.x
    let ly = r.midY - bounds.height / 2 - bounds.origin.y
    ctx.textPosition = CGPoint(x: lx, y: ly)
    CTLineDraw(line, ctx)
}

// 4. Sculpted Dark-Walnut & Antique-Gold Plaque Banner: "WORD FACTORY"
let bannerW: CGFloat = 1040
let bannerH: CGFloat = 148
let bannerRect = CGRect(x: (CGFloat(W) - bannerW) / 2, y: 40, width: bannerW, height: bannerH)

// Soft drop shadow + 3D bottom lip
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -8), blur: 18, color: CGColor(red: 0.12, green: 0.08, blue: 0.04, alpha: 0.42))
ctx.addPath(roundedRect(CGRect(x: bannerRect.minX, y: bannerRect.minY - 9, width: bannerW, height: bannerH), r: 22))
ctx.setFillColor(CGColor(red: 0.12, green: 0.08, blue: 0.05, alpha: 1.0))
ctx.fillPath()
ctx.restoreGState()

// Deep walnut plaque body
ctx.saveGState()
ctx.addPath(roundedRect(bannerRect, r: 22))
ctx.clip()
let plaqueColors = [
    CGColor(red: 0.25, green: 0.18, blue: 0.13, alpha: 1.0),
    CGColor(red: 0.15, green: 0.11, blue: 0.08, alpha: 1.0),
] as CFArray
if let pg = CGGradient(colorsSpace: cs, colors: plaqueColors, locations: [0, 1]) {
    ctx.drawLinearGradient(pg, start: CGPoint(x: 0, y: bannerRect.maxY), end: CGPoint(x: 0, y: bannerRect.minY), options: [])
}
ctx.restoreGState()

// Double brass inlaid border + 4 brass corner rivets
ctx.addPath(roundedRect(bannerRect.insetBy(dx: 2.5, dy: 2.5), r: 20))
ctx.setStrokeColor(CGColor(red: 0.84, green: 0.65, blue: 0.26, alpha: 1.0))
ctx.setLineWidth(5)
ctx.strokePath()

ctx.addPath(roundedRect(bannerRect.insetBy(dx: 11, dy: 11), r: 14))
ctx.setStrokeColor(CGColor(red: 0.94, green: 0.82, blue: 0.52, alpha: 0.52))
ctx.setLineWidth(1.8)
ctx.strokePath()

let rivetOffsets: [(CGFloat, CGFloat)] = [
    (bannerRect.minX + 26, bannerRect.maxY - 26),
    (bannerRect.maxX - 26, bannerRect.maxY - 26),
    (bannerRect.minX + 26, bannerRect.minY + 26),
    (bannerRect.maxX - 26, bannerRect.minY + 26),
]
for (rx, ry) in rivetOffsets {
    ctx.setFillColor(CGColor(red: 0.88, green: 0.70, blue: 0.30, alpha: 1.0))
    ctx.fillEllipse(in: CGRect(x: rx - 7, y: ry - 7, width: 14, height: 14))
    ctx.setStrokeColor(CGColor(red: 0.22, green: 0.14, blue: 0.06, alpha: 0.9))
    ctx.setLineWidth(2)
    ctx.strokeEllipse(in: CGRect(x: rx - 7, y: ry - 7, width: 14, height: 14))
}

// Engraved gold-leaf "WORD FACTORY" title centered inside walnut plaque
let titleText = "WORD FACTORY"
let shadowAttrs = [
    kCTFontAttributeName as NSAttributedString.Key: serifMainFont,
    kCTKernAttributeName as NSAttributedString.Key: 6.5,
    kCTForegroundColorAttributeName as NSAttributedString.Key: CGColor(red: 0.06, green: 0.04, blue: 0.02, alpha: 0.88),
] as [NSAttributedString.Key: Any]
let goldAttrs = [
    kCTFontAttributeName as NSAttributedString.Key: serifMainFont,
    kCTKernAttributeName as NSAttributedString.Key: 6.5,
    kCTForegroundColorAttributeName as NSAttributedString.Key: CGColor(red: 0.97, green: 0.85, blue: 0.54, alpha: 1.0),
] as [NSAttributedString.Key: Any]

let shadowLine = CTLineCreateWithAttributedString(NSAttributedString(string: titleText, attributes: shadowAttrs))
let goldLine = CTLineCreateWithAttributedString(NSAttributedString(string: titleText, attributes: goldAttrs))
let tb = CTLineGetBoundsWithOptions(goldLine, .useGlyphPathBounds)
let txPos = bannerRect.midX - tb.width / 2 - tb.origin.x
let tyPos = bannerRect.midY - tb.height / 2 - tb.origin.y

ctx.textPosition = CGPoint(x: txPos, y: tyPos - 5)
CTLineDraw(shadowLine, ctx)
ctx.textPosition = CGPoint(x: txPos, y: tyPos)
CTLineDraw(goldLine, ctx)

// Save crisp transparent PNG
if let outImg = ctx.makeImage(),
   let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: outPath) as CFURL, UTType.png.identifier as CFString, 1, nil) {
    CGImageDestinationAddImage(dest, outImg, nil)
    CGImageDestinationFinalize(dest)
    print("Generated transparent logo: \(outPath)")
}
