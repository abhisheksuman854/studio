import Foundation
import Vision
import AppKit

struct LandmarkPoint: Codable {
    let x: Double
    let y: Double
}

struct LandmarkRegion: Codable {
    let points: [LandmarkPoint]
}

struct FaceLandmarksOutput: Codable {
    let detected: Bool
    let imageWidth: Double
    let imageHeight: Double
    let boundingBox: [Double] // [x, y, w, h] in pixel coordinates (top-left origin)
    let leftEye: [LandmarkPoint]
    let rightEye: [LandmarkPoint]
    let leftPupil: LandmarkPoint?
    let rightPupil: LandmarkPoint?
    let leftEyebrow: [LandmarkPoint]
    let rightEyebrow: [LandmarkPoint]
    let outerLips: [LandmarkPoint]
    let innerLips: [LandmarkPoint]
    let nose: [LandmarkPoint]
    let noseCrest: [LandmarkPoint]
    let medianLine: [LandmarkPoint]
    let faceContour: [LandmarkPoint]
}

guard CommandLine.arguments.count > 1 else {
    fputs("Usage: detect_face_landmarks <image_path>\n", stderr)
    exit(1)
}

let imagePath = CommandLine.arguments[1]
let imgUrl = URL(fileURLWithPath: imagePath)

guard let nsImg = NSImage(contentsOf: imgUrl),
      let cgImg = nsImg.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    let empty = FaceLandmarksOutput(detected: false, imageWidth: 0, imageHeight: 0, boundingBox: [], leftEye: [], rightEye: [], leftPupil: nil, rightPupil: nil, leftEyebrow: [], rightEyebrow: [], outerLips: [], innerLips: [], nose: [], noseCrest: [], medianLine: [], faceContour: [])
    let data = try! JSONEncoder().encode(empty)
    FileHandle.standardOutput.write(data)
    exit(0)
}

let W = Double(cgImg.width)
let H = Double(cgImg.height)

let req = VNDetectFaceLandmarksRequest()
let handler = VNImageRequestHandler(cgImage: cgImg, options: [:])
try? handler.perform([req])

guard let results = req.results, let face = results.first, let lm = face.landmarks else {
    let empty = FaceLandmarksOutput(detected: false, imageWidth: W, imageHeight: H, boundingBox: [], leftEye: [], rightEye: [], leftPupil: nil, rightPupil: nil, leftEyebrow: [], rightEyebrow: [], outerLips: [], innerLips: [], nose: [], noseCrest: [], medianLine: [], faceContour: [])
    let data = try! JSONEncoder().encode(empty)
    FileHandle.standardOutput.write(data)
    exit(0)
}

let bb = face.boundingBox
// Convert Vision coordinates (bottom-left origin) to standard image coordinates (top-left origin)
let pixelBB = [
    Double(bb.origin.x) * W,
    (1.0 - Double(bb.origin.y) - Double(bb.size.height)) * H,
    Double(bb.size.width) * W,
    Double(bb.size.height) * H
]

func toPixel(_ pt: CGPoint) -> LandmarkPoint {
    let px = (Double(bb.origin.x) + Double(pt.x) * Double(bb.size.width)) * W
    let py = (1.0 - (Double(bb.origin.y) + Double(pt.y) * Double(bb.size.height))) * H
    return LandmarkPoint(x: px, y: py)
}

func mapPoints(_ region: VNFaceLandmarkRegion2D?) -> [LandmarkPoint] {
    guard let r = region else { return [] }
    return r.normalizedPoints.map { toPixel($0) }
}

let lPupil = lm.leftPupil?.normalizedPoints.first.map { toPixel($0) }
let rPupil = lm.rightPupil?.normalizedPoints.first.map { toPixel($0) }

let output = FaceLandmarksOutput(
    detected: true,
    imageWidth: W,
    imageHeight: H,
    boundingBox: pixelBB,
    leftEye: mapPoints(lm.leftEye),
    rightEye: mapPoints(lm.rightEye),
    leftPupil: lPupil,
    rightPupil: rPupil,
    leftEyebrow: mapPoints(lm.leftEyebrow),
    rightEyebrow: mapPoints(lm.rightEyebrow),
    outerLips: mapPoints(lm.outerLips),
    innerLips: mapPoints(lm.innerLips),
    nose: mapPoints(lm.nose),
    noseCrest: mapPoints(lm.noseCrest),
    medianLine: mapPoints(lm.medianLine),
    faceContour: mapPoints(lm.faceContour)
)

let encoder = JSONEncoder()
encoder.outputFormatting = .prettyPrinted
let jsonData = try! encoder.encode(output)
FileHandle.standardOutput.write(jsonData)
