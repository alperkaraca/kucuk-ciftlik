# Third-party notices

## Random123 (Philox4x32-10)

`src/core/rng.mjs` contains a JavaScript translation of the Philox4x32-10 round function and key schedule from `include/Random123/philox.h`. Nothing else of Random123 is included, and it is not a dependency of this project.

- Source: <https://github.com/DEShawResearch/random123>
- Release: `v1.14.0`, commit `726a093cd9a73f3ec3c8d7a70ff10ed8efec8d13`
- `include/Random123/philox.h` SHA-256: `6c2ef219a855885499a73b338d5f41dafe079618b2dae2f60ea86ee785d771e2`
- `LICENSE` SHA-256: `5fd0885ab205878bd90c19144677286252eb9b988c1545a3a910edfe1e27b6df`

The known-answer numbers in `tests/fixtures/rng-vectors.json` come from the same release (`tests/kat_vectors`, SHA-256 `aab5ebabf40003f63d6d87b24cbd2c8a02652e00cf8bad64226fd50586929183`) and from its C code.

`LICENSE` carries the notice for 2010-2012; the header of `philox.h` carries the same terms for 2010-2011.

```
Copyright 2010-2012, D. E. Shaw Research.
Copyright 2010-2011, D. E. Shaw Research.
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

* Redistributions of source code must retain the above copyright
  notice, this list of conditions, and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright
  notice, this list of conditions, and the following disclaimer in the
  documentation and/or other materials provided with the distribution.

* Neither the name of D. E. Shaw Research nor the names of its
  contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
