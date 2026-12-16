import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let cardsDir = "/Users/nicartjay/Documents/CodePrj/Wordfactory/client/public/cards"
let backupDir = "/Users/nicartjay/.gemini/antigravity/brain/929d80cf-f04f-41e4-b1ba-951b023f0b0a/scratch/cards_backup"

let targetTints: [(String, Double, Double, Double)] = [
    ("011", 0.08, 0.26, 0.24),
    ("012", 0.12, 0.22, 0.22),
    ("025", 0.12, 0.24, 0.18),
    ("029", 0.22, 0.08, 0.12),
    ("030", 0.23, 0.08, 0.13),
    ("031", 0.21, 0.09, 0.12),
    ("039", 0.23, 0.08, 0.13),
    ("041", 0.22, 0.09, 0.12),
    ("061", 0.07, 0.20, 0.33),
    ("074", 0.26, 0.07, 0.28),
    ("079", 0.26, 0.08, 0.27),
    ("093", 0.24, 0.15, 0.07),
    ("095", 0.13, 0.12, 0.25),
]

func isPaperPixel(_ r: Int, _ g: Int, _ b: Int) -> Bool {
    let mx = max(r, max(g, b))
    let mn = min(r, min(g, b))
    let luma = 0.299 * Double(r) + 0.587 * Double(g) + 0.114 * Double(b)
    return luma >= 182.0 && (mx - mn) <= 46
}

// Re-crop cleanly from backup (exact border trim without interior fade) then BFS-flood ONLY outer connected paper!
for (id, tr, tg, tb) in targetTints {
    let bakURL = URL(fileURLWithPath: "\(backupDir)/\(id).jpg")
    let outURL = URL(fileURLWithPath: "\(cardsDir)/\(id).jpg")
    let srcURL = FileManager.default.fileExists(atPath: bakURL.path) ? bakURL : outURL

    guard let src = CGImageSourceCreateWithURL(srcURL as CFURL, nil),
          let origImg = CGImageSourceCreateImageAtIndex(src, 0, nil) else { continue }

    // First trim ~12% outer paper margin cleanly to make subject bold & centered
    let ow = origImg.width, oh = origImg.height
    let inset = Int(Double(min(ow, oh)) * 0.10)
    let cropped = origImg.cropping(to: CGRect(x: inset, y: inset, width: ow - inset * 2, height: oh - inset * 2)) ?? origImg

    let w = 512, h = 512
    var data = [UInt8](repeating: 0, count: w * h * 4)
    let cs = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
        data: &data, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
        space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { continue }
    ctx.interpolationQuality = .high
    ctx.draw(cropped, in: CGRect(x: 0, y: 0, width: w, height: h))

    // BFS flood fill from all 4 outer edges through connected pale paper pixels ONLY!
    var bgMask = [UInt8](repeating: 0, count: w * h)
    var queue: [Int] = []
    queue.reserveCapacity(w * h / 2)

    func trySeed(_ x: Int, _ y: Int) {
        let p = y * w + x
        if bgMask[p] != 0 { return }
        let idx = p * 4
        if isPaperPixel(Int(data[idx]), Int(data[idx + 1]), Int(data[idx + 2])) {
            bgMask[p] = 1
            queue.append(p)
        }
    }

    for x in 0..<w {
        trySeed(x, 0)
        trySeed(x, h - 1)
    }
    for y in 0..<h {
        trySeed(0, y)
        trySeed(w - 1, y)
    }

    var head = 0
    while head < queue.count {
        let p = queue[head]
        head += 1
        let x = p % w
        let y = p / w
        if x > 0 { trySeed(x - 1, y) }
        if x + 1 < w { trySeed(x + 1, y) }
        if y > 0 { trySeed(x, y - 1) }
        if y + 1 < h { trySeed(x, y + 1) }
    }

    // Smooth 2-pass feather on bgMask for clean watercolor anti-aliasing along ink outlines
    var maskF = bgMask.map { Double($0) }
    for _ in 0..<2 {
        var next = maskF
        for y in 1..<(h - 1) {
            for x in 1..<(w - 1) {
                let p = y * w + x
                next[p] = (maskF[p] * 2.0 + maskF[p - 1] + maskF[p + 1] + maskF[p - w] + maskF[p + w]) / 6.0
            }
        }
        maskF = next
    }

    let cx = Double(w) * 0.5
    let cy = Double(h) * 0.5
    let maxDist = hypot(cx, cy)

    for y in 0..<h {
        for x in 0..<w {
            let p = y * w + x
            let m = maskF[p]
            let idx = p * 4
            let dist = hypot(Double(x) - cx, Double(y) - cy) / maxDist

            if m > 0.01 {
                let r = Double(data[idx]) / 255.0
                let g = Double(data[idx + 1]) / 255.0
                let b = Double(data[idx + 2]) / 255.0
                // Preserve real paper grain tooth while washing into deep atmospheric watercolor
                let tooth = 0.72 + 0.38 * ((r + g + b) / 3.0)
                let radial = 1.25 - 0.55 * dist
                let wr = tr * tooth * radial
                let wg = tg * tooth * radial
                let wb = tb * tooth * radial

                data[idx] = UInt8(max(0, min(255, Int((r * (1.0 - m) + wr * m) * 255.0))))
                data[idx + 1] = UInt8(max(0, min(255, Int((g * (1.0 - m) + wg * m) * 255.0))))
                data[idx + 2] = UInt8(max(0, min(255, Int((b * (1.0 - m) + wb * m) * 255.0))))
            }
        }
    }

    if let outImg = ctx.makeImage(),
       let dest = CGImageDestinationCreateWithURL(outURL as CFURL, UTType.jpeg.identifier as CFString, 1, nil) {
        let props: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: 0.86]
        CGImageDestinationAddImage(dest, outImg, props as CFDictionary)
        CGImageDestinationFinalize(dest)
        print("BFS-washed \(id).jpg (bg pixels: \(queue.count))")
    }
}
