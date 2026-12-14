# Notices of the code that runs the model

The Studio's karaoke copy runs the model (see `ATTRIBUTION.md`) with these libraries, in a worker bundle of its own
(`site/assets/js/vocal-worker.ts`) and with the ONNX runtime's WebAssembly, which the release serves from the site's
own origin. The code of this repository is licensed under AGPL-3.0; the libraries below are not covered by it and keep
their own licences.

## ONNX Runtime Web

`onnxruntime-web` 1.29.0 (<https://onnxruntime.ai/>), Copyright (c) Microsoft Corporation, MIT licence (text below).
Its WebGPU code includes parts under the Apache License 2.0, Copyright Google LLC, whose notices stay in the bundle.

## web-audio-separation

`web-audio-separation` 0.3.0 (<https://github.com/incidentist/web-audio-separation>), Copyright (c) 2026 Dan Kurtz,
MIT licence (text below). It runs the MDX-Net model: the spectrogram transforms and the chunking around it.

### MIT licence

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## pffft

web-audio-separation carries a WebAssembly build of pffft (<https://github.com/marton78/pffft>, commit
`a4b03590cc2a4bea56f9721996e3057835799179`) for its Fourier transforms. Its licence:

Copyright (c) 2020 Dario Mambro (dario.mambro@gmail.com)\
Copyright (c) 2019 Hayati Ayguen (h_ayguen@web.de)\
Copyright (c) 2013 Julien Pommier (pommier@modartt.com)

Copyright (c) 2004 the University Corporation for Atmospheric Research ("UCAR"). All rights reserved. Developed by
NCAR's Computational and Information Systems Laboratory, UCAR, www.cisl.ucar.edu.

Redistribution and use of the Software in source and binary forms, with or without modification, is permitted provided
that the following conditions are met:

- Neither the names of NCAR's Computational and Information Systems Laboratory, the University Corporation for
  Atmospheric Research, nor the names of its sponsors or contributors may be used to endorse or promote products
  derived from this Software without specific prior written permission.
- Redistributions of source code must retain the above copyright notices, this list of conditions, and the disclaimer
  below.
- Redistributions in binary form must reproduce the above copyright notice, this list of conditions, and the
  disclaimer below in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING, BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE CONTRIBUTORS
OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS WITH THE SOFTWARE.
