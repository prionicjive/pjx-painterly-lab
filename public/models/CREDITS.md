# Model credits

These models are by other people and keep their own licences. The licence of this repository does not cover them.

| File | Work | By | Licence | Taken from |
|---|---|---|---|---|
| `portrait.glb` | "Infinite, 3D Head Scan" | Lee Perry-Smith, www.triplegangers.com | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) | [three.js examples](https://github.com/mrdoob/three.js/tree/dev/examples/models/gltf/LeePerrySmith) |
| `knight.glb` | Knight, from KayKit Adventurers Character Pack 1.0 | Kay Lousberg, www.kaylousberg.com | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [KayKit](https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0) |
| `flowers.glb` | Glass Vase with Flowers | Eric Chadwick (vase), Rico Cilliers (flowers) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Khronos](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/GlassVaseFlowers) |
| `chess.glb` | A Beautiful Game | © 2020 ASWF, MaterialX Project; original assets by Moeen Sayed and Mujtaba Sayed for SideFX; © 2022 Ed Mackey, conversion to glTF | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [Khronos](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/ABeautifulGame) |
| `tokyo.glb` | [Littlest Tokyo](https://sketchfab.com/models/94b24a60dc1b48248de50bf087c0f042) | [glenatron](https://sketchfab.com/glenatron) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [three.js examples](https://github.com/mrdoob/three.js/blob/dev/examples/models/gltf/LittlestTokyo.glb) |
| `lantern.glb` | Lantern | sbtron, Frank Galligan | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Khronos](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Lantern) |

## Changes made

All six were compressed with [glTF Transform](https://gltf-transform.dev) 4.5: `gltf-transform optimize in.glb out.glb --compress meshopt --texture-compress webp --texture-size 1024 --simplify false`. Beyond that:

- Portrait: the colour and surface-direction pictures were packed into the file, and the texture coordinates flipped to match.
- Knight: only four of the 76 animations were kept, and the spare weapons and shields were removed.
- Chess: pictures are 512 pixels wide, and the shapes were simplified from 574,000 to 185,000 triangles.
- Tokyo: Draco compression was replaced with meshopt.
