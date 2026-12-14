# Vocal-removal model

The Studio's "karaoke copy" runs the **UVR-MDX-NET Inst HQ 3** model in the visitor's browser to take the lead
vocal out of a backing track. The model file is downloaded the first time a karaoke copy is made and kept in the
browser's Cache Storage. It is **not in this repository**: the release workflow fetches it into the site
(`make vocal-assets`), and `.gitignore` keeps it out of git.

- **Licence: none stated by its authors.** No licence file or model card of the UVR project, of KUIELab or of the
  model's author names a licence for these weights. What the Ultimate Vocal Remover repository
  (<https://github.com/Anjok07/ultimatevocalremovergui>) says is that its MIT licence "covers the UVR code only.
  It does not cover the libraries, programs, fonts, networks or models that UVR brings together. Each of those
  keeps its own license, set by its own authors" (`README.md`), and that "Models are not part of UVR. Each model
  you download belongs to its authors" (`THIRD_PARTY_NOTICES.md`). The Hugging Face repository the file is taken
  from is tagged `license: mit`; that is the tag of the person who re-uploaded the files, not a statement by their
  authors, and it is not relied on here.
- **Maintainer's decision:** on 14 December 2026 the maintainer decided to ship this model although its authors
  state no licence for the weights, and not to ask the authors for one. The decision is the maintainer's
  ([#273](https://github.com/gjed/singing-practice/issues/273)); this file records it and gives no legal advice. If
  the authors state a licence, or ask for the file to be removed, this file and the release step change with it.
- **Credit:** Anjok07 and the Ultimate Vocal Remover team, who trained and published the model, built on the
  MDX-Net network of KUIELab and Woosung Choi (<https://github.com/kuielab/mdx-net>, MIT, code only).
- **Source of the file:** <https://huggingface.co/Blane187/all_public_uvr_models>, file
  `UVR-MDX-NET-Inst_HQ_3.onnx` at revision `fddec39677560e41e3194f24a9e4c4cd32ef0e83`, fetched from
  <https://huggingface.co/Blane187/all_public_uvr_models/resolve/fddec39677560e41e3194f24a9e4c4cd32ef0e83/UVR-MDX-NET-Inst_HQ_3.onnx>.
- **Changes:** none. The file is served as published, in 32-bit floats (no fp16 conversion), so every WebGPU
  adapter can run it, with or without `shader-f16`.
- **Size and checksum of the served file:** 66,759,214 bytes (63.7 MiB), SHA-256
  `317554b07fe1ea5279a77f2b1520a41ea4b93432560c4ffd08792c30fddf9adc`. The release checks it
  (`site/vocal-assets.sha256`) and fails if it differs.

The code in this repository is licensed under AGPL-3.0. The model's weights are not covered by it. The
libraries that run the model are credited in `NOTICES.md` next to this file.
