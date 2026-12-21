import { measuring, profiler } from './core/profiler';
// profiling only: ?ablate=caustics,surface,... leaves those passes out to measure their cost
const ABLATE = new URLSearchParams(location.search).get('ablate') ?? '';
import type { Gpu } from './core/gpu';
import { POND } from './config';
import { Layout, SceneUniforms } from './core/scene-uniforms';
import { PondBed } from './pond/pond-bed';
import { WaterSurface } from './water/water-surface';
import { Caustics } from './water/caustics';
import { WaterFields } from './water/water-fields';
import { PondRenderer } from './render/pond-renderer';
import { KoiRenderer } from './fish/koi-renderer';
import { LilyRenderer } from './plants/lily-renderer';

/**
 * Owns the pond's GPU systems and the order they run in each frame:
 *   water fields, surface (compute) -> caustics (bed space) -> water lilies (their shade,
 *   then their own layer) -> koi (shadows, then colour through flat water) -> pond (full
 *   screen: bed, koi composite, surface, lilies on top).
 * A touch on the water (`touch`) adds rings to the surface and calls the koi over.
 */
export class PondScene {
  readonly layout = new Layout();
  private uniforms: SceneUniforms;
  private bed: PondBed;
  private surface: WaterSurface;
  private caustics: Caustics;
  private fields: WaterFields;
  private renderer: PondRenderer;
  private koi: KoiRenderer;
  private lilies: LilyRenderer;
  private width = 1;
  private height = 1;
  private ready = false;
  private time = 0;

  constructor(private gpu: Gpu) {
    const { device, format } = gpu;
    this.uniforms = new SceneUniforms(device);
    this.bed = new PondBed(device, this.uniforms.buffer);
    this.surface = new WaterSurface(device, this.uniforms.buffer);
    this.caustics = new Caustics(device, this.uniforms.buffer);
    this.fields = new WaterFields(device, this.uniforms.buffer);
    this.renderer = new PondRenderer(device, format, this.uniforms.buffer);
    this.koi = new KoiRenderer(device, this.uniforms.buffer);
    this.lilies = new LilyRenderer(device, this.uniforms.buffer);
  }

  /**
   * Rebuilds what depends on the shape of the view. `detailHeight` is the tallest canvas the
   * view will be drawn at: the bed is generated once at that sharpness and then left alone.
   * `insets` keeps shares of the view (from its left, right, top, bottom edge) clear of koi
   * and plants, for the page's text.
   */
  resize(width: number, height: number, detailHeight = height, insets?: readonly number[]) {
    this.width = width; this.height = height;
    if (insets) this.layout.setInsets(...insets);
    this.layout.update(width / height);
    this.uniforms.write(width, height, this.layout, 0, 0);
    this.bed.generate(this.layout, detailHeight);
    this.surface.resize(this.layout);
    this.caustics.resize(this.layout, this.surface.texture, this.bed.geo);
    this.fields.resize(this.layout);
    this.lilies.resize(this.layout, { surface: this.surface.texture, fields: this.fields.texture });
    this.koi.resize(this.layout, { caustics: this.caustics.texture, geo: this.bed.geo, fields: this.fields.texture, lilyShadow: this.lilies.shadow });
    this.setRenderSize(width, height);
    this.ready = true;
  }

  /**
   * Moves the koi's and the plants' part of the view without touching anything else: the
   * plants are laid out afresh, the koi swim over by themselves.
   */
  setStage(insets: readonly number[]) {
    if (!this.layout.setInsets(...insets) || !this.ready) return;
    this.lilies.resize(this.layout, { surface: this.surface.texture, fields: this.fields.texture });
    this.koi.resize(this.layout, { caustics: this.caustics.texture, geo: this.bed.geo, fields: this.fields.texture, lilyShadow: this.lilies.shadow });
    this.setRenderSize(this.width, this.height);
  }

  /** Changes only the resolution of the picture (same view): cheap, used by adaptive quality. */
  setRenderSize(width: number, height: number) {
    this.width = width; this.height = height;
    this.koi.setRenderSize(width, height);
    this.lilies.setRenderSize(width, height);
    this.renderer.bind({
      surface: this.surface.texture, geo: this.bed.geo, albedo: this.bed.albedo,
      light: this.bed.light, caustics: this.caustics.texture, causticsSharp: this.caustics.sharp,
      fields: this.fields.texture,
      koi: this.koi.color, koiDepth: this.koi.depth, koiShadow: this.koi.shadow,
      lily: this.lilies.color, lilyShadow: this.lilies.shadow,
    });
  }

  /**
   * A touch on the water, at this share of the view's width and height from its top left
   * corner: rings spread from the place, and the koi come to see what fell in.
   */
  touch(u: number, v: number) {
    if (!this.ready) return;
    const halfH = this.layout.tanHalfFov * POND.camera.height, halfW = halfH * this.layout.aspect;
    const x = (2 * u - 1) * halfW, y = (1 - 2 * v) * halfH;
    this.surface.touch(x, y, this.time);
    this.koi.lure(x, y);
  }

  frame(time: number, dt: number) {
    this.time = time;
    const { device, context } = this.gpu;
    this.uniforms.write(this.width, this.height, this.layout, time, dt);
    const c0 = measuring ? performance.now() : 0;
    this.koi.update(dt);
    const c1 = measuring ? performance.now() : 0;
    this.lilies.update(dt, time, this.koi.swimmers);
    const enc = device.createCommandEncoder({ label: 'frame' });
    if (!ABLATE.includes('fields')) this.fields.encode(enc);
    if (!ABLATE.includes('surface')) this.surface.encode(enc, time);
    if (!ABLATE.includes('caustics')) this.caustics.encode(enc);
    if (!ABLATE.includes('lilies')) this.lilies.encode(enc);
    if (!ABLATE.includes('koi')) this.koi.encode(enc);
    this.renderer.encode(enc, context.getCurrentTexture().createView());
    profiler.endFrame(enc);
    device.queue.submit([enc.finish()]);
    profiler.afterSubmit();
    if (measuring) profiler.cpu(c1 - c0, performance.now() - c0);
  }

  /** For inspection (?stats): where each koi's head is, in metres from the middle of the view. */
  koiHeads() { return this.koi.heads(); }
  /** For inspection (?stats): every leaf and flower afloat. */
  lilyList() { return this.lilies.list(); }
}
