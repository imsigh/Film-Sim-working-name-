# Process Sim (iOS)

Monochrome Process Simulator as a camera app. It exposes a simulated black and white film with the phone's RAW
capture, develops it in a simulated bath, and prints it.

## Layout

- `ProcessCore/` — the simulation, pure Swift, no Apple frameworks. Emulsion (crystal population, photon statistics,
  latent image), bath chemistry (agents, pH, bromide, exhaustion, agitation), sensitometry, spectral response, paper.
  It is a line-for-line port of the web version's `model.js` and is tested against numbers generated from it.
- `App/` — the iOS app. `Renderer.swift` and `Shaders.swift` run the simulation across the frame in Metal;
  `Camera.swift` captures ProRAW or Bayer RAW and decodes it to linear scene light; `Views.swift` is the interface.

## Build

Needs a Mac with Xcode 15 or later and [XcodeGen](https://github.com/yonaskolb/XcodeGen).

    brew install xcodegen
    cd App
    xcodegen
    open ProcessSim.xcodeproj

Pick your team under Signing & Capabilities, then run on an iPhone (iOS 17+). The simulator has no camera;
use the Library button there.

## Test the core

    cd ProcessCore
    swift test -c release

## Status

`ProcessCore` builds and passes its tests on Linux. The app target has been syntax-checked only: it was written
without access to Xcode, so expect to fix compile errors on first build. Things to check on a device first:

1. The developed image is the right way up (`dest.isFlipped` in `Renderer.setSource`).
2. RAW frames look correctly exposed before development (`Camera.sceneImage`).
3. Memory at 12 MP on the oldest phone you care about (`Renderer.maxSide`).
