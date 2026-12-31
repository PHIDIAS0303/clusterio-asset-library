// The log2 and exp2 coefficients are from Paul Mineiro's fastapprox
// (fastlog.h and fastexp.h). https://github.com/etheory/fastapprox
/*
Copyright (C) 2011 Paul Mineiro
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of Paul Mineiro nor the names of other contributors
  may be used to endorse or promote products derived from this
  software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
*/

const f = Math.fround;

// Evaluate the stock growth curve on [0, 1]. Even when the prototype's
// exponent is one, the approximate log and its inverse do not cancel.
// Isolated opacity ramps distinguish that round trip from a linear clock.
export function elapsedGrowth(completed, duration) {
  const age = f(completed / duration);
  if (age <= 0 || age >= 1) return age;

  // Decompose the age arithmetically so this works in a browser without
  // any dependence on the byte order of a floating-point representation.
  const exponent = Math.floor(Math.log2(age));
  const mantissa = age / 2 ** (exponent + 1);
  const bin = f(126 + exponent + 2 * mantissa);
  const slope = f(f(1.498030302) * mantissa);
  const correction = f(f(1.72587999) / f(f(0.3520887068) + mantissa));
  const log = f(f(f(bin - f(124.22551499)) - slope) - correction);
  if (log >= 0) return 1;

  // For negative logarithms the fractional coordinate ranges over (0, 1].
  // Preserve the individual single-precision operations at each boundary.
  const fraction = f(1 + log - Math.ceil(log));
  const curve = f(f(27.7280233) / f(f(4.84252568) - fraction));
  const encoded = f(f(f(log + f(121.2740575)) + curve) - f(f(1.49012907) * fraction));
  const power = Math.floor(encoded);
  return Math.min(1, (1 + (encoded - power)) * 2 ** (power - 127));
}
