#!/bin/sh
# Exercise the actual Swift validation logic without credentials or networking.
set -eu
cd "$(dirname "$0")/.."
{
  echo 'import Foundation'
  sed -n '/^struct AdContactDraft {/,/^}/p' ios/AdPilot/AssistantWorkflow.swift
  sed -n '/^enum VideoRequirement: Hashable {/,/^}/p' ios/AdPilot/VideoStudio.swift
  cat <<'SWIFT'
var choice = AdContactDraft(workspace: "one")
func check(_ expected: VideoRequirement?, basic: Bool = false, paid: Bool = true,
           images: Bool = false, photos: Int = 0, narration: String = "", workspace: String = "one") {
    let result = VideoRequirement.missing(workspace: workspace, basic: basic, paidEnabled: paid,
        usePhotos: images, photoCount: photos, contact: choice, narration: narration, duration: 8)
    precondition(result == expected, "Expected \(String(describing: expected)), got \(String(describing: result))")
}
check(.workspace, workspace: "")
check(.model, paid: false)
check(.photos, basic: true)
check(.photos, images: true)
check(.contact)
choice.method = "none"
check(nil)
check(nil, basic: true, paid: false, photos: 1)
check(nil, images: true, photos: 1)
check(.contact, workspace: "two")
choice.method = "whatsapp"
choice.value = "123"
check(.contact)
choice.value = "+٩٧١ ٥٠ ١٢٣ ٤٥٦٧"
check(nil)
check(nil, narration: String(repeating: "ب", count: 144))
check(.narration, narration: String(repeating: "ب", count: 145))
print("Video Studio validation passed")
SWIFT
} | swift -module-cache-path "${TMPDIR:-/tmp}/adpilot-test-swift-modules" -
