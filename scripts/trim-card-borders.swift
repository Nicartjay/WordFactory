import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let cardsDir = "/Users/nicartjay/Documents/CodePrj/Wordfactory/client/public/cards"
let backupDir = "/Users/nicartjay/.gemini/antigravity/brain/929d80cf-f04f-41e4-b1ba-951b023f0b0a/scratch/cards_backup"
let fm = FileManager.default
try? fm.createDirectory(atPath: backupDir, withIntermediateDirectories: true)

func isPaper(_ r: Int, _ g: Int, _ b: Int) -> Bool {
    let mx = max(r, max(g, b))
    let mn = min(r, min(g, b))
    return r >= 205 && g >= 198 && b >= 180 && (mx - mn) <= 38
}

func luma(_ r: Int, _ g: Int, _ b: Int) -> Double {
    return 0.299 * Double(r) + 0.587 * Double(g) + 0.114 * Double(b)
}

func loadBitmap(url: URL) -> (CGImage, [UInt8], Int, Int)? {
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
    let w = img.width
    let h = img.height
    var data = [UInt8](repeating: 0, count: w * h * 4)
    let cs = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
        data: &data,
        width: w,
        height: h,
        bitsPerComponent: 8,
        bytesPerRow: w * 4,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    return (img, data, w, h)
}

func saveResizedJpeg(image: CGImage, outURL: URL, size: Int = 512) {
    let cs = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
        data: nil,
        width: size,
        height: size,
        bitsPerComponent: 8,
        bytesPerRow: size * 4,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
    ) else { return }
    ctx.interpolationQuality = .high
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
    guard let outImg = ctx.makeImage(),
          let dest = CGImageDestinationCreateWithURL(outURL as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { return }
    let props: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: 0.86]
    CGImageDestinationAddImage(dest, outImg, props as CFDictionary)
    CGImageDestinationFinalize(dest)
}

var trimmedList: [String] = []
var whiteVignetteList: [String] = []

for i in 1...100 {
    let id = String(format: "%03d", i)
    let fileURL = URL(fileURLWithPath: "\(cardsDir)/\(id).jpg")
    guard let (img, data, w, h) = loadBitmap(url: fileURL) else { continue }

    func px(_ x: Int, _ y: Int) -> (Int, Int, Int) {
        let idx = (y * w + x) * 4
        return (Int(data[idx]), Int(data[idx + 1]), Int(data[idx + 2]))
    }

    func rowPaperFrac(_ y: Int) -> Double {
        var cnt = 0
        for x in 0..<w {
            let (r, g, b) = px(x, y)
            if isPaper(r, g, b) { cnt += 1 }
        }
        return Double(cnt) / Double(w)
    }

    func colPaperFrac(_ x: Int) -> Double {
        var cnt = 0
        for y in 0..<h {
            let (r, g, b) = px(x, y)
            if isPaper(r, g, b) { cnt += 1 }
        }
        return Double(cnt) / Double(h)
    }

    func rowAvgLuma(_ y: Int, _ x0: Int, _ x1: Int) -> Double {
        var s = 0.0
        for x in x0..<x1 {
            let (r, g, b) = px(x, y)
            s += luma(r, g, b)
        }
        return s / Double(max(1, x1 - x0))
    }

    func colAvgLuma(_ x: Int, _ y0: Int, _ y1: Int) -> Double {
        var s = 0.0
        for y in y0..<y1 {
            let (r, g, b) = px(x, y)
            s += luma(r, g, b)
        }
        return s / Double(max(1, y1 - y0))
    }

    let maxScan = Int(Double(w) * 0.24)
    var top = 0
    while top < maxScan && rowPaperFrac(top) >= 0.85 { top += 1 }
    var bottom = 0
    while bottom < maxScan && rowPaperFrac(h - 1 - bottom) >= 0.85 { bottom += 1 }
    var left = 0
    while left < maxScan && colPaperFrac(left) >= 0.85 { left += 1 }
    var right = 0
    while right < maxScan && colPaperFrac(w - 1 - right) >= 0.85 { right += 1 }

    // Only trim if all 4 sides (or at least 3 sides) clearly have a paper margin
    let borderedSides = [top, bottom, left, right].filter { $0 >= 3 }.count
    if borderedSides >= 3 {
        // Backup original once
        let bakURL = URL(fileURLWithPath: "\(backupDir)/\(id).jpg")
        if !fm.fileExists(atPath: bakURL.path) {
            try? fm.copyItem(at: fileURL, to: bakURL)
        }

        // Check if this is a white-paper vignette (inner corners just inside border are STILL white paper!)
        let testInset = min(w / 4, max(top, max(left, 10)) + 26)
        let innerCorners = [
            px(testInset, testInset),
            px(w - 1 - testInset, testInset),
            px(testInset, h - 1 - testInset),
            px(w - 1 - testInset, h - 1 - testInset),
        ]
        let whiteCornerCount = innerCorners.filter { isPaper($0.0, $0.1, $0.2) }.count
        if whiteCornerCount >= 3 {
            whiteVignetteList.append(id)
        }

        // Step cleanly past any thin dark painted rectangle outline right inside the paper border
        let xStart = max(0, left + 8)
        let xEnd = min(w, w - right - 8)
        let yStart = max(0, top + 8)
        let yEnd = min(h, h - bottom - 8)

        var t2 = top
        while t2 < top + 14 && rowAvgLuma(t2, xStart, xEnd) < 88 { t2 += 1 }
        var b2 = bottom
        while b2 < bottom + 14 && rowAvgLuma(h - 1 - b2, xStart, xEnd) < 88 { b2 += 1 }
        var l2 = left
        while l2 < left + 14 && colAvgLuma(l2, yStart, yEnd) < 88 { l2 += 1 }
        var r2 = right
        while r2 < right + 14 && colAvgLuma(w - 1 - r2, yStart, yEnd) < 88 { r2 += 1 }

        // Add 5px clean full-bleed inset so zero edge hairline remains
        let pad = 5
        let cx0 = min(w / 3, l2 + pad)
        let cy0 = min(h / 3, t2 + pad)
        let cx1 = max(w * 2 / 3, w - r2 - pad)
        let cy1 = max(h * 2 / 3, h - b2 - pad)

        // Make crop a crisp centered 1:1 square
        let bw = cx1 - cx0
        let bh = cy1 - cy0
        let side = min(bw, bh)
        let sqX = cx0 + (bw - side) / 2
        let sqY = cy0 + (bh - side) / 2

        let cropRect = CGRect(x: sqX, y: sqY, width: side, height: side)
        if let cropped = img.cropping(to: cropRect) {
            saveResizedJpeg(image: cropped, outURL: fileURL, size: 512)
            trimmedList.append("\(id)(t:\(t2),b:\(b2),l:\(l2),r:\(r2))")
        }
    }
}

print("Trimmed bordered paintings (\(trimmedList.count)): \(trimmedList.joined(separator: ", "))")
print("White-background vignette cards (\(whiteVignetteList.count)): \(whiteVignetteList.joined(separator: ", "))")
