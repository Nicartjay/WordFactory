import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let outDir = "/Users/nicartjay/Documents/CodePrj/Wordfactory/client/public/attributes"
try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

struct AttrSpec {
    let name: String
    let bgLight: (CGFloat, CGFloat, CGFloat)
    let bgDark: (CGFloat, CGFloat, CGFloat)
    let rim: (CGFloat, CGFloat, CGFloat)
    let glyph: (CGFloat, CGFloat, CGFloat)
}

let specs: [AttrSpec] = [
    AttrSpec(name: "light",  bgLight: (0.98, 0.78, 0.24), bgDark: (0.58, 0.34, 0.04), rim: (1.00, 0.92, 0.58), glyph: (1.00, 0.99, 0.92)),
    AttrSpec(name: "fire",   bgLight: (0.95, 0.36, 0.14), bgDark: (0.50, 0.09, 0.06), rim: (1.00, 0.68, 0.36), glyph: (1.00, 0.95, 0.78)),
    AttrSpec(name: "frost",  bgLight: (0.22, 0.78, 0.94), bgDark: (0.05, 0.30, 0.48), rim: (0.72, 0.95, 1.00), glyph: (0.95, 0.99, 1.00)),
    AttrSpec(name: "storm",  bgLight: (0.24, 0.44, 0.88), bgDark: (0.09, 0.15, 0.40), rim: (0.98, 0.86, 0.32), glyph: (1.00, 0.92, 0.38)),
    AttrSpec(name: "shadow", bgLight: (0.48, 0.20, 0.72), bgDark: (0.16, 0.06, 0.28), rim: (0.86, 0.66, 0.98), glyph: (0.97, 0.91, 1.00)),
    AttrSpec(name: "chrono", bgLight: (0.14, 0.68, 0.62), bgDark: (0.04, 0.28, 0.28), rim: (0.62, 0.94, 0.88), glyph: (0.98, 0.95, 0.82)),
    AttrSpec(name: "void",   bgLight: (0.64, 0.18, 0.76), bgDark: (0.20, 0.04, 0.28), rim: (0.95, 0.64, 0.98), glyph: (1.00, 0.93, 1.00)),
    AttrSpec(name: "gold",   bgLight: (0.88, 0.62, 0.14), bgDark: (0.42, 0.24, 0.04), rim: (1.00, 0.88, 0.46), glyph: (1.00, 0.96, 0.78)),
]

let size = 96
let cs = CGColorSpaceCreateDeviceRGB()

func roundedRectPath(_ rect: CGRect, radius: CGFloat) -> CGPath {
    CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
}

func drawGlyph(_ ctx: CGContext, name: String, color: CGColor) {
    ctx.saveGState()
    // Crisp dark drop shadow under every symbol so it pops at 14px!
    ctx.setShadow(offset: CGSize(width: 0, height: -2), blur: 3, color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.65))
    ctx.setFillColor(color)
    ctx.setStrokeColor(color)
    ctx.setLineCap(.round)
    ctx.setLineJoin(.round)

    let cx: CGFloat = 48
    let cy: CGFloat = 48

    switch name {
    case "light":
        // Bold 8-ray sunburst
        ctx.addEllipse(in: CGRect(x: cx - 12, y: cy - 12, width: 24, height: 24))
        ctx.fillPath()
        for i in 0..<8 {
            let a = CGFloat(i) * (.pi / 4.0)
            let r1: CGFloat = 17
            let r2: CGFloat = i % 2 == 0 ? 31 : 26
            ctx.move(to: CGPoint(x: cx + cos(a) * r1, y: cy + sin(a) * r1))
            ctx.addLine(to: CGPoint(x: cx + cos(a) * r2, y: cy + sin(a) * r2))
        }
        ctx.setLineWidth(5.5)
        ctx.strokePath()

    case "fire":
        // Iconic bold single flame silhouette (flipped Y in CGContext: +Y is UP)
        let p = CGMutablePath()
        p.move(to: CGPoint(x: cx, y: 78))
        p.addCurve(to: CGPoint(x: 72, y: 40), control1: CGPoint(x: 68, y: 64), control2: CGPoint(x: 74, y: 52))
        p.addCurve(to: CGPoint(x: cx, y: 18), control1: CGPoint(x: 70, y: 24), control2: CGPoint(x: 58, y: 18))
        p.addCurve(to: CGPoint(x: 24, y: 42), control1: CGPoint(x: 34, y: 18), control2: CGPoint(x: 23, y: 26))
        p.addCurve(to: CGPoint(x: 35, y: 62), control1: CGPoint(x: 25, y: 52), control2: CGPoint(x: 30, y: 56))
        p.addCurve(to: CGPoint(x: 38, y: 50), control1: CGPoint(x: 36, y: 57), control2: CGPoint(x: 37, y: 52))
        p.addCurve(to: CGPoint(x: cx, y: 78), control1: CGPoint(x: 42, y: 60), control2: CGPoint(x: 44, y: 70))
        p.closeSubpath()
        ctx.addPath(p)
        ctx.fillPath()
        // Inner dark flame cutout for crisp depth
        ctx.setShadow(offset: .zero, blur: 0, color: nil)
        ctx.setFillColor(CGColor(red: 0.72, green: 0.16, blue: 0.06, alpha: 0.9))
        let inner = CGMutablePath()
        inner.move(to: CGPoint(x: cx, y: 50))
        inner.addCurve(to: CGPoint(x: 58, y: 31), control1: CGPoint(x: 56, y: 44), control2: CGPoint(x: 59, y: 37))
        inner.addCurve(to: CGPoint(x: cx, y: 23), control1: CGPoint(x: 57, y: 26), control2: CGPoint(x: 53, y: 23))
        inner.addCurve(to: CGPoint(x: 38, y: 32), control1: CGPoint(x: 43, y: 23), control2: CGPoint(x: 38, y: 26))
        inner.addCurve(to: CGPoint(x: cx, y: 50), control1: CGPoint(x: 38, y: 38), control2: CGPoint(x: 42, y: 45))
        inner.closeSubpath()
        ctx.addPath(inner)
        ctx.fillPath()

    case "frost":
        // Bold 6-point snow crystal star
        ctx.setLineWidth(6.0)
        for i in 0..<3 {
            let a = CGFloat(i) * (.pi / 3.0) + .pi / 6.0
            let r: CGFloat = 29
            ctx.move(to: CGPoint(x: cx - cos(a) * r, y: cy - sin(a) * r))
            ctx.addLine(to: CGPoint(x: cx + cos(a) * r, y: cy + sin(a) * r))
        }
        ctx.strokePath()
        // Crisp chevrons on each of 6 tips
        ctx.setLineWidth(4.5)
        for i in 0..<6 {
            let a = CGFloat(i) * (.pi / 3.0) + .pi / 6.0
            let bx = cx + cos(a) * 18
            let by = cy + sin(a) * 18
            let a1 = a + 0.65
            let a2 = a - 0.65
            ctx.move(to: CGPoint(x: bx + cos(a1) * 9, y: by + sin(a1) * 9))
            ctx.addLine(to: CGPoint(x: bx, y: by))
            ctx.addLine(to: CGPoint(x: bx + cos(a2) * 9, y: by + sin(a2) * 9))
        }
        ctx.strokePath()
        ctx.addEllipse(in: CGRect(x: cx - 7, y: cy - 7, width: 14, height: 14))
        ctx.fillPath()

    case "storm":
        // Bold sharp lightning bolt
        let p = CGMutablePath()
        p.move(to: CGPoint(x: 56, y: 78))
        p.addLine(to: CGPoint(x: 26, y: 45))
        p.addLine(to: CGPoint(x: 47, y: 45))
        p.addLine(to: CGPoint(x: 38, y: 18))
        p.addLine(to: CGPoint(x: 70, y: 52))
        p.addLine(to: CGPoint(x: 49, y: 52))
        p.closeSubpath()
        ctx.addPath(p)
        ctx.fillPath()

    case "shadow":
        // Clean razor-sharp crescent moon via two smooth curves + 4-point star
        let p = CGMutablePath()
        p.move(to: CGPoint(x: 56, y: 74))
        p.addCurve(to: CGPoint(x: 20, y: 48), control1: CGPoint(x: 34, y: 74), control2: CGPoint(x: 20, y: 63))
        p.addCurve(to: CGPoint(x: 56, y: 22), control1: CGPoint(x: 20, y: 33), control2: CGPoint(x: 34, y: 22))
        p.addCurve(to: CGPoint(x: 68, y: 26), control1: CGPoint(x: 61, y: 22), control2: CGPoint(x: 65, y: 24))
        p.addCurve(to: CGPoint(x: 42, y: 48), control1: CGPoint(x: 52, y: 28), control2: CGPoint(x: 42, y: 37))
        p.addCurve(to: CGPoint(x: 68, y: 70), control1: CGPoint(x: 42, y: 59), control2: CGPoint(x: 52, y: 68))
        p.addCurve(to: CGPoint(x: 56, y: 74), control1: CGPoint(x: 65, y: 72), control2: CGPoint(x: 61, y: 74))
        p.closeSubpath()
        ctx.addPath(p)
        ctx.fillPath()
        // Crisp 4-point star in the crescent hollow
        let s = CGMutablePath()
        let sx: CGFloat = 64, sy: CGFloat = 49
        s.move(to: CGPoint(x: sx, y: sy + 11))
        s.addLine(to: CGPoint(x: sx + 3.4, y: sy + 3.4))
        s.addLine(to: CGPoint(x: sx + 11, y: sy))
        s.addLine(to: CGPoint(x: sx + 3.4, y: sy - 3.4))
        s.addLine(to: CGPoint(x: sx, y: sy - 11))
        s.addLine(to: CGPoint(x: sx - 3.4, y: sy - 3.4))
        s.addLine(to: CGPoint(x: sx - 11, y: sy))
        s.addLine(to: CGPoint(x: sx - 3.4, y: sy + 3.4))
        s.closeSubpath()
        ctx.addPath(s)
        ctx.fillPath()

    case "chrono":
        // Bold crisp hourglass icon
        let p = CGMutablePath()
        p.move(to: CGPoint(x: 26, y: 74))
        p.addLine(to: CGPoint(x: 70, y: 74))
        p.addLine(to: CGPoint(x: 53, y: 48))
        p.addLine(to: CGPoint(x: 70, y: 22))
        p.addLine(to: CGPoint(x: 26, y: 22))
        p.addLine(to: CGPoint(x: 43, y: 48))
        p.closeSubpath()
        ctx.setLineWidth(5.5)
        ctx.addPath(p)
        ctx.strokePath()
        // Top & bottom bars
        ctx.fill(CGRect(x: 22, y: 72, width: 52, height: 6))
        ctx.fill(CGRect(x: 22, y: 18, width: 52, height: 6))
        // Bottom sand triangle
        let sand = CGMutablePath()
        sand.move(to: CGPoint(x: 48, y: 40))
        sand.addLine(to: CGPoint(x: 62, y: 25))
        sand.addLine(to: CGPoint(x: 34, y: 25))
        sand.closeSubpath()
        ctx.addPath(sand)
        ctx.fillPath()

    case "void":
        // Bold swirling cosmic vortex / portal spiral
        ctx.setLineWidth(5.5)
        for arm in 0..<3 {
            let baseAngle = CGFloat(arm) * (2.0 * .pi / 3.0)
            let p = CGMutablePath()
            for step in 0...28 {
                let t = CGFloat(step) / 28.0
                let r = 6.0 + t * 24.0
                let a = baseAngle + t * 2.55
                let pt = CGPoint(x: cx + cos(a) * r, y: cy + sin(a) * r)
                if step == 0 { p.move(to: pt) } else { p.addLine(to: pt) }
            }
            ctx.addPath(p)
            ctx.strokePath()
        }
        ctx.addEllipse(in: CGRect(x: cx - 7, y: cy - 7, width: 14, height: 14))
        ctx.fillPath()

    case "gold":
        // Iconic bold 3-peak royal crown
        let p = CGMutablePath()
        p.move(to: CGPoint(x: 22, y: 26))
        p.addLine(to: CGPoint(x: 74, y: 26))
        p.addLine(to: CGPoint(x: 77, y: 62))
        p.addLine(to: CGPoint(x: 61, y: 47))
        p.addLine(to: CGPoint(x: 48, y: 72))
        p.addLine(to: CGPoint(x: 35, y: 47))
        p.addLine(to: CGPoint(x: 19, y: 62))
        p.closeSubpath()
        ctx.addPath(p)
        ctx.fillPath()
        // Base band accent
        ctx.setShadow(offset: .zero, blur: 0, color: nil)
        ctx.setFillColor(CGColor(red: 0.45, green: 0.24, blue: 0.04, alpha: 0.85))
        ctx.fill(CGRect(x: 25, y: 31, width: 46, height: 5))

    default:
        break
    }
    ctx.restoreGState()
}

for spec in specs {
    let dstURL = URL(fileURLWithPath: "\(outDir)/\(spec.name).png")
    guard let ctx = CGContext(
        data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: size * 4,
        space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { continue }

    ctx.clear(CGRect(x: 0, y: 0, width: size, height: size))

    let outer = CGRect(x: 4, y: 4, width: CGFloat(size) - 8, height: CGFloat(size) - 8)
    let inner = outer.insetBy(dx: 4, dy: 4)

    // 1. Rich radial metallic enamel gem fill inside curved-corner square (transparent outside!)
    ctx.saveGState()
    ctx.addPath(roundedRectPath(inner, radius: 15))
    ctx.clip()
    let colors = [
        CGColor(red: spec.bgLight.0, green: spec.bgLight.1, blue: spec.bgLight.2, alpha: 1.0),
        CGColor(red: spec.bgDark.0, green: spec.bgDark.1, blue: spec.bgDark.2, alpha: 1.0),
    ] as CFArray
    if let grad = CGGradient(colorsSpace: cs, colors: colors, locations: [0.0, 1.0]) {
        ctx.drawRadialGradient(
            grad,
            startCenter: CGPoint(x: 42, y: 62), startRadius: 0,
            endCenter: CGPoint(x: 48, y: 48), endRadius: 54,
            options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        )
    }

    // Subtle glossy gem dome specular at top edge
    ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.18))
    ctx.fillEllipse(in: CGRect(x: 14, y: 54, width: 68, height: 34))

    // 2. Bold high-contrast elemental symbol icon
    drawGlyph(ctx, name: spec.name, color: CGColor(red: spec.glyph.0, green: spec.glyph.1, blue: spec.glyph.2, alpha: 1.0))
    ctx.restoreGState()

    // 3. Crisp dark-and-metallic bevel rim
    ctx.addPath(roundedRectPath(outer, radius: 18))
    ctx.setStrokeColor(CGColor(red: 0.10, green: 0.07, blue: 0.05, alpha: 0.96))
    ctx.setLineWidth(6.5)
    ctx.strokePath()

    ctx.addPath(roundedRectPath(outer.insetBy(dx: 1.5, dy: 1.5), radius: 16.5))
    ctx.setStrokeColor(CGColor(red: spec.rim.0, green: spec.rim.1, blue: spec.rim.2, alpha: 1.0))
    ctx.setLineWidth(3.6)
    ctx.strokePath()

    if let outImg = ctx.makeImage(),
       let dest = CGImageDestinationCreateWithURL(dstURL as CFURL, UTType.png.identifier as CFString, 1, nil) {
        CGImageDestinationAddImage(dest, outImg, nil)
        CGImageDestinationFinalize(dest)
        print("Rendered icon emblem: \(spec.name).png")
    }
}
