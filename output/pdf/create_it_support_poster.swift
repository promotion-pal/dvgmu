import AppKit
import CoreText
import Foundation

let destination = "/Users/rost/Desktop/ДВГМУ/dvgmu/output/pdf/it-support-a4.pdf"
let targetURL = "https://api.mentor.fesmu.ru/support"
let page = CGRect(x: 0, y: 0, width: 595.28, height: 841.89)

try FileManager.default.createDirectory(atPath: "/Users/rost/Desktop/ДВГМУ/dvgmu/output/pdf", withIntermediateDirectories: true)
let consumer = CGDataConsumer(url: URL(fileURLWithPath: destination) as CFURL)!
var mediaBox = page
let pdf = CGContext(consumer: consumer, mediaBox: &mediaBox, nil)!

let navy = CGColor(red: 0.075, green: 0.15, blue: 0.25, alpha: 1)
let blue = CGColor(red: 0.12, green: 0.37, blue: 0.73, alpha: 1)
let sky = CGColor(red: 0.89, green: 0.94, blue: 0.99, alpha: 1)
let pale = CGColor(red: 0.96, green: 0.98, blue: 1, alpha: 1)
let orange = CGColor(red: 0.98, green: 0.55, blue: 0.22, alpha: 1)
let ink = CGColor(red: 0.12, green: 0.19, blue: 0.28, alpha: 1)
let muted = CGColor(red: 0.34, green: 0.42, blue: 0.52, alpha: 1)
let white = CGColor(gray: 1, alpha: 1)

func text(_ value: String, x: CGFloat, y: CGFloat, size: CGFloat, font: String = "Arial", color: CGColor = navy) {
    let ctFont = CTFontCreateWithName(font as CFString, size, nil)
    let attrs: [NSAttributedString.Key: Any] = [
        NSAttributedString.Key(kCTFontAttributeName as String): ctFont,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): color
    ]
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: value, attributes: attrs))
    pdf.textPosition = CGPoint(x: x, y: y)
    CTLineDraw(line, pdf)
}

func rounded(_ rect: CGRect, radius: CGFloat, fill: CGColor, stroke: CGColor? = nil, width: CGFloat = 1) {
    let path = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
    pdf.setFillColor(fill)
    pdf.addPath(path)
    if let stroke {
        pdf.setStrokeColor(stroke)
        pdf.setLineWidth(width)
        pdf.drawPath(using: .fillStroke)
    } else {
        pdf.fillPath()
    }
}

func drawCat(x: CGFloat, y: CGFloat, scale: CGFloat) {
    pdf.saveGState()
    pdf.translateBy(x: x, y: y)
    pdf.scaleBy(x: scale, y: scale)

    // Tail
    let tail = CGMutablePath()
    tail.move(to: CGPoint(x: 34, y: 53))
    tail.addCurve(to: CGPoint(x: 9, y: 91), control1: CGPoint(x: 6, y: 61), control2: CGPoint(x: 8, y: 84))
    tail.addCurve(to: CGPoint(x: 32, y: 97), control1: CGPoint(x: 14, y: 106), control2: CGPoint(x: 27, y: 106))
    pdf.addPath(tail)
    pdf.setStrokeColor(orange)
    pdf.setLineWidth(10)
    pdf.setLineCap(.round)
    pdf.strokePath()

    // Body and head
    pdf.setFillColor(orange)
    pdf.fillEllipse(in: CGRect(x: 26, y: 1, width: 88, height: 106))
    let ears = CGMutablePath()
    ears.move(to: CGPoint(x: 35, y: 89)); ears.addLine(to: CGPoint(x: 32, y: 127)); ears.addLine(to: CGPoint(x: 61, y: 108)); ears.closeSubpath()
    ears.move(to: CGPoint(x: 79, y: 108)); ears.addLine(to: CGPoint(x: 107, y: 128)); ears.addLine(to: CGPoint(x: 102, y: 89)); ears.closeSubpath()
    pdf.addPath(ears); pdf.fillPath()
    pdf.setFillColor(CGColor(red: 1, green: 0.72, blue: 0.47, alpha: 1))
    let inner = CGMutablePath()
    inner.move(to: CGPoint(x: 41, y: 99)); inner.addLine(to: CGPoint(x: 39, y: 116)); inner.addLine(to: CGPoint(x: 55, y: 106)); inner.closeSubpath()
    inner.move(to: CGPoint(x: 86, y: 106)); inner.addLine(to: CGPoint(x: 100, y: 116)); inner.addLine(to: CGPoint(x: 98, y: 99)); inner.closeSubpath()
    pdf.addPath(inner); pdf.fillPath()
    pdf.setFillColor(orange)
    pdf.fillEllipse(in: CGRect(x: 28, y: 52, width: 84, height: 68))

    // Cream muzzle and paws
    pdf.setFillColor(CGColor(red: 1, green: 0.91, blue: 0.79, alpha: 1))
    pdf.fillEllipse(in: CGRect(x: 43, y: 57, width: 54, height: 27))
    pdf.fillEllipse(in: CGRect(x: 38, y: 1, width: 33, height: 22))
    pdf.fillEllipse(in: CGRect(x: 70, y: 1, width: 33, height: 22))
    // eyes, nose, smile, whiskers
    pdf.setFillColor(navy)
    pdf.fillEllipse(in: CGRect(x: 49, y: 91, width: 5, height: 7))
    pdf.fillEllipse(in: CGRect(x: 84, y: 91, width: 5, height: 7))
    pdf.setFillColor(CGColor(red: 0.78, green: 0.32, blue: 0.31, alpha: 1))
    let nose = CGMutablePath()
    nose.move(to: CGPoint(x: 66, y: 78)); nose.addLine(to: CGPoint(x: 73, y: 78)); nose.addLine(to: CGPoint(x: 69.5, y: 73)); nose.closeSubpath()
    pdf.addPath(nose); pdf.fillPath()
    pdf.setStrokeColor(navy); pdf.setLineWidth(1.7); pdf.setLineCap(.round)
    pdf.move(to: CGPoint(x: 69.5, y: 73)); pdf.addCurve(to: CGPoint(x: 62, y: 68), control1: CGPoint(x: 68, y: 68), control2: CGPoint(x: 65, y: 67)); pdf.strokePath()
    pdf.move(to: CGPoint(x: 69.5, y: 73)); pdf.addCurve(to: CGPoint(x: 77, y: 68), control1: CGPoint(x: 71, y: 68), control2: CGPoint(x: 74, y: 67)); pdf.strokePath()
    for (x1, y1, x2, y2) in [(47.0,74.0,31.0,78.0),(47.0,69.0,31.0,67.0),(91.0,74.0,107.0,78.0),(91.0,69.0,107.0,67.0)] {
        pdf.move(to: CGPoint(x: x1, y: y1)); pdf.addLine(to: CGPoint(x: x2, y: y2)); pdf.strokePath()
    }

    // Raised paw
    pdf.setStrokeColor(orange); pdf.setLineWidth(11); pdf.setLineCap(.round)
    pdf.move(to: CGPoint(x: 100, y: 44)); pdf.addCurve(to: CGPoint(x: 124, y: 70), control1: CGPoint(x: 113, y: 44), control2: CGPoint(x: 119, y: 55)); pdf.strokePath()
    pdf.setFillColor(CGColor(red: 1, green: 0.91, blue: 0.79, alpha: 1))
    pdf.fillEllipse(in: CGRect(x: 115, y: 66, width: 18, height: 18))

    pdf.restoreGState()
}

// QR image from the exact production support URL.
func gfMultiply(_ lhs: UInt8, _ rhs: UInt8) -> UInt8 {
    var a = Int(lhs), b = Int(rhs), result = 0
    while b != 0 {
        if (b & 1) != 0 { result ^= a }
        b >>= 1
        a <<= 1
        if (a & 0x100) != 0 { a ^= 0x11D }
    }
    return UInt8(result)
}

func qrMatrix(_ message: String) -> [[Bool]] {
    let version = 4, size = 17 + 4 * version, dataCapacity = 80, eccCount = 20
    let bytes = Array(message.utf8)
    precondition(bytes.count < 256 && 4 + 8 + bytes.count * 8 <= dataCapacity * 8)
    var bits: [Bool] = []
    func appendBits(_ value: Int, _ count: Int) { for bit in (0..<count).reversed() { bits.append(((value >> bit) & 1) != 0) } }
    appendBits(0b0100, 4)
    appendBits(bytes.count, 8)
    for byte in bytes { appendBits(Int(byte), 8) }
    for _ in 0..<min(4, dataCapacity * 8 - bits.count) { bits.append(false) }
    while bits.count % 8 != 0 { bits.append(false) }
    var data: [UInt8] = []
    for offset in stride(from: 0, to: bits.count, by: 8) {
        var byte: UInt8 = 0
        for i in 0..<8 { byte = (byte << 1) | (bits[offset + i] ? 1 : 0) }
        data.append(byte)
    }
    var pad: UInt8 = 0xEC
    while data.count < dataCapacity { data.append(pad); pad = pad == 0xEC ? 0x11 : 0xEC }

    var generator: [UInt8] = [1]
    var root: UInt8 = 1
    for _ in 0..<eccCount {
        var next = Array(repeating: UInt8(0), count: generator.count + 1)
        for j in generator.indices {
            next[j] ^= generator[j]
            next[j + 1] ^= gfMultiply(generator[j], root)
        }
        generator = next
        root = gfMultiply(root, 2)
    }
    var remainder = data + Array(repeating: UInt8(0), count: eccCount)
    for i in 0..<data.count {
        let factor = remainder[i]
        if factor != 0 { for j in generator.indices { remainder[i + j] ^= gfMultiply(generator[j], factor) } }
    }
    let codewords = data + Array(remainder.suffix(eccCount))
    var codeBits: [Bool] = []
    for byte in codewords { for bit in (0..<8).reversed() { codeBits.append(((byte >> bit) & 1) != 0) } }

    var modules = Array(repeating: Array(repeating: false, count: size), count: size)
    var function = Array(repeating: Array(repeating: false, count: size), count: size)
    func setFunction(_ x: Int, _ y: Int, _ dark: Bool) { modules[y][x] = dark; function[y][x] = true }
    func finder(_ cx: Int, _ cy: Int) {
        for dy in -1...7 { for dx in -1...7 {
            let x = cx + dx, y = cy + dy
            if x >= 0 && x < size && y >= 0 && y < size {
                let dark = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6 && (max(abs(dx - 3), abs(dy - 3)) == 3 || max(abs(dx - 3), abs(dy - 3)) <= 1)
                setFunction(x, y, dark)
            }
        } }
    }
    finder(0, 0); finder(size - 7, 0); finder(0, size - 7)
    for i in 8..<(size - 8) { setFunction(6, i, i % 2 == 0); setFunction(i, 6, i % 2 == 0) }
    for dy in -2...2 { for dx in -2...2 { setFunction(26 + dx, 26 + dy, max(abs(dx), abs(dy)) == 2 || (dx == 0 && dy == 0)) } }

    // Reserve both copies of the format information and the fixed dark module.
    for i in 0...5 { setFunction(8, i, false) }
    setFunction(8, 7, false); setFunction(8, 8, false); setFunction(7, 8, false)
    for i in 9...14 { setFunction(14 - i, 8, false) }
    for i in 0...7 { setFunction(size - 1 - i, 8, false) }
    for i in 8...14 { setFunction(8, size - 15 + i, false) }
    setFunction(8, size - 8, true)

    var bitIndex = 0
    var right = size - 1
    var upward = true
    while right >= 1 {
        if right == 6 { right -= 1 }
        for vert in 0..<size {
            let y = upward ? size - 1 - vert : vert
            for dx in 0...1 {
                let x = right - dx
                if !function[y][x] {
                    let value = bitIndex < codeBits.count ? codeBits[bitIndex] : false
                    let masked = ((x + y) % 2 == 0) // mask pattern 0
                    modules[y][x] = value != masked
                    bitIndex += 1
                }
            }
        }
        upward.toggle()
        right -= 2
    }
    precondition(bitIndex == 807, "Unexpected number of version 4 QR data modules: \(bitIndex)")
    let formatData = (0b01 << 3) | 0 // error correction L, mask 0
    var rem = formatData << 10
    for bit in stride(from: 14, through: 10, by: -1) where ((rem >> bit) & 1) != 0 { rem ^= 0x537 << (bit - 10) }
    let format = ((formatData << 10) | rem) ^ 0x5412
    precondition(format == 0x77C4, "Unexpected QR format bits")
    for i in 0...5 { modules[i][8] = ((format >> i) & 1) != 0 }
    modules[7][8] = ((format >> 6) & 1) != 0
    modules[8][8] = ((format >> 7) & 1) != 0
    modules[8][7] = ((format >> 8) & 1) != 0
    for i in 9...14 { modules[8][14 - i] = ((format >> i) & 1) != 0 }
    for i in 0...7 { modules[8][size - 1 - i] = ((format >> i) & 1) != 0 }
    for i in 8...14 { modules[size - 15 + i][8] = ((format >> i) & 1) != 0 }
    modules[size - 8][8] = true
    return modules
}

let qr = qrMatrix(targetURL)
let quiet = 4, pixelPerModule = 12
let bitmapSize = (qr.count + quiet * 2) * pixelPerModule
let bitmap = CGContext(data: nil, width: bitmapSize, height: bitmapSize, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
bitmap.setFillColor(white); bitmap.fill(CGRect(x: 0, y: 0, width: bitmapSize, height: bitmapSize))
bitmap.setFillColor(CGColor(gray: 0, alpha: 1))
for y in qr.indices { for x in qr.indices where qr[y][x] {
    let px = (x + quiet) * pixelPerModule
    let py = (qr.count - 1 - y + quiet) * pixelPerModule
    bitmap.fill(CGRect(x: px, y: py, width: pixelPerModule, height: pixelPerModule))
} }
let qrImage = bitmap.makeImage()!

// A4 page background and accent motif.
pdf.beginPDFPage(nil)
pdf.setFillColor(white); pdf.fill(page)
pdf.setFillColor(pale); pdf.fill(CGRect(x: 0, y: 0, width: page.width, height: 841))
text("IT-поддержка", x: 52, y: 737, size: 48, font: "Arial-BoldMT", color: navy)
text("Сканируйте QR-код и оставьте заявку", x: 55, y: 700, size: 17, color: muted)

// Main information card.
rounded(CGRect(x: 98, y: 260, width: 399, height: 399), radius: 25, fill: sky)
rounded(CGRect(x: 112, y: 274, width: 371, height: 371), radius: 19, fill: white, stroke: CGColor(red: 0.81, green: 0.88, blue: 0.96, alpha: 1), width: 1)
pdf.interpolationQuality = .none
pdf.draw(qrImage, in: CGRect(x: 130, y: 292, width: 335, height: 335))

// Friendly cat asks for a request, without competing with the QR code.
drawCat(x: 137, y: 76, scale: 0.92)
text("Мяу! Оставьте заявку!", x: 271, y: 124, size: 16, font: "Arial-BoldMT", color: navy)

pdf.endPDFPage()
pdf.closePDF()

print("Created \(destination)")
print("Encoded QR payload: \(targetURL)")
