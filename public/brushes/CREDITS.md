# Brush mark credits

`src/marks.webp` holds 16 real brush marks, cut from two scanned sheets of black strokes painted by hand on white paper. They come from [ArtisticStyleRoboticPainting](https://github.com/Ardibid/ArtisticStyleRoboticPainting) by Ardavan Bidgoli, Manuel Ladron De Guevara, Cinnie Hsiung, Jean Oh and Eunsu Kang ([paper](https://arxiv.org/abs/2007.03647)), files `processed_data/brushstroke_scans/01.jpg` and `02.jpg` at commit `699b891`, under the MIT license below.

`tools/brush-marks.mjs` found the strokes, straightened them, and kept two things of each: where there is paint, and which bristle ridges catch more light than their surroundings.

## License of the scans

MIT License

Copyright (c) 2020 Ardavan Bidgoli

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
