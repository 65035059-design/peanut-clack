/* 花生桌宠 · WebGL2 渲染器（v0.17.0 S1）。
 * 只做一件事：把变形后的网格画出来，双纹理混合（换帧交叉淡入）+ 眨眼层 + 大角度歪头层。
 * 拿不到 WebGL2 或着色器编译失败时返回 null，由调用方退回 S0 的 <img> 管线。
 * 浏览器里挂到 window.PEANUT_GL。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PEANUT_GL = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const VERT = `#version 300 es
in vec2 aPos; in vec2 aUV; out vec2 vUV;
uniform vec2 uSize;
void main(){ vUV = aUV; vec2 p = aPos / uSize * 2.0 - 1.0; gl_Position = vec4(p.x, -p.y, 0.0, 1.0); }`;

  const FRAG = `#version 300 es
precision mediump float;
uniform sampler2D uA; uniform sampler2D uB; uniform sampler2D uC; uniform sampler2D uD; uniform sampler2D uE;
uniform float uMix; uniform float uBlink; uniform float uTilt; uniform float uTiltMix;
in vec2 vUV; out vec4 o;
void main(){
  vec4 c = mix(texture(uA, vUV), texture(uB, vUV), uMix);
  if (uBlink > 0.0) c = mix(c, texture(uC, vUV), uBlink);
  if (uTilt > 0.0) {
    vec4 over = mix(texture(uD, vUV), texture(uE, vUV), uTiltMix);
    c = mix(c, over, uTilt);
  }
  o = c;
}`;

  function createRenderer(canvas, frameW, frameH) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: true,
      // 待机零 CPU 时循环会停掉；保留绘图缓冲，避免窗口重绘后狗消失。
      preserveDrawingBuffer: true,
    });
    if (!gl) return null;

    function compile(type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || '着色器编译失败');
      return sh;
    }

    let prog;
    try {
      prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || '着色器链接失败');
    } catch (err) {
      return null;
    }
    gl.useProgram(prog);

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    const aUV = gl.getAttribLocation(prog, 'aUV');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aUV);
    gl.vertexAttribPointer(aUV, 2, gl.FLOAT, false, 16, 8);
    const ebo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const uSize = gl.getUniformLocation(prog, 'uSize');
    const uMix = gl.getUniformLocation(prog, 'uMix');
    const uBlink = gl.getUniformLocation(prog, 'uBlink');
    const uTilt = gl.getUniformLocation(prog, 'uTilt');
    const uTiltMix = gl.getUniformLocation(prog, 'uTiltMix');
    gl.uniform2f(uSize, frameW, frameH);
    gl.uniform1i(gl.getUniformLocation(prog, 'uA'), 0);
    gl.uniform1i(gl.getUniformLocation(prog, 'uB'), 1);
    gl.uniform1i(gl.getUniformLocation(prog, 'uC'), 2);
    gl.uniform1i(gl.getUniformLocation(prog, 'uD'), 3);
    gl.uniform1i(gl.getUniformLocation(prog, 'uE'), 4);

    let triCount = 0;
    let vertexCount = 0;
    let lost = false;
    const lostHandlers = [];
    const restoredHandlers = [];

    function onLostEvent(event) {
      event.preventDefault();
      lost = true;
      lostHandlers.forEach((fn) => { try { fn(); } catch { /* 忽略 */ } });
    }

    function onRestoredEvent() {
      lost = false;
      restoredHandlers.forEach((fn) => { try { fn(); } catch { /* 忽略 */ } });
    }

    canvas.addEventListener('webglcontextlost', onLostEvent);
    canvas.addEventListener('webglcontextrestored', onRestoredEvent);

    function setMesh(mesh, vbuf) {
      vertexCount = mesh.count;
      triCount = mesh.tris.length;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, vbuf.byteLength, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.tris, gl.STATIC_DRAW);
    }

    function uploadTexture(img) {
      const tex = gl.createTexture();
      if (!tex) return null;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (gl.getError() !== gl.NO_ERROR) {
        gl.deleteTexture(tex);
        return null;
      }
      return tex;
    }

    function deleteTexture(tex) {
      if (tex) gl.deleteTexture(tex);
    }

    function bindUnit(unit, tex) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex || null);
    }

    /* state: { a, b, c, d, e, mix, blink, tilt, tiltMix, vbuf } */
    function draw(state) {
      if (lost) return false;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, state.vbuf);
      bindUnit(0, state.a);
      bindUnit(1, state.b);
      bindUnit(2, state.c || state.b);
      bindUnit(3, state.d || state.b);
      bindUnit(4, state.e || state.d || state.b);
      gl.uniform1f(uMix, state.mix);
      gl.uniform1f(uBlink, state.c ? state.blink : 0);
      gl.uniform1f(uTilt, state.d ? state.tilt : 0);
      gl.uniform1f(uTiltMix, state.tiltMix == null ? 1 : state.tiltMix);
      if (!triCount) return true;
      gl.drawElements(gl.TRIANGLES, triCount, gl.UNSIGNED_SHORT, 0);
      return true;
    }

    return {
      gl,
      setMesh,
      uploadTexture,
      deleteTexture,
      draw,
      get triCount() { return triCount; },
      get vertexCount() { return vertexCount; },
      get lost() { return lost; },
      onLost(fn) { lostHandlers.push(fn); },
      onRestored(fn) { restoredHandlers.push(fn); },
      dispose() {
        canvas.removeEventListener('webglcontextlost', onLostEvent);
        canvas.removeEventListener('webglcontextrestored', onRestoredEvent);
        lostHandlers.length = 0;
        restoredHandlers.length = 0;
      },
    };
  }

  return { createRenderer };
}));
