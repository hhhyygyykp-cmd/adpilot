// macOS only. One source on stdin, monochrome subject coverage on stdout.
import Foundation
import Vision
import CoreImage
import CoreGraphics
import ImageIO

@available(macOS 14.0, *)
func subject() throws {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    let input = VNImageRequestHandler(data: data, options: [:])
    let request = VNGenerateForegroundInstanceMaskRequest()
    try input.perform([request])
    guard let observation = request.results?.first, observation.allInstances.count == 1 else { exit(2) }
    let mask = try observation.generateScaledMaskForImage(forInstances: observation.allInstances, from: input)
    let canvas = CIContext(options: [.cacheIntermediates: false])
    guard let png = canvas.pngRepresentation(of: CIImage(cvPixelBuffer: mask), format: .L8, colorSpace: CGColorSpaceCreateDeviceGray()) else { exit(3) }
    FileHandle.standardOutput.write(png)
}
if #available(macOS 14.0, *) { try subject() } else { exit(4) }
