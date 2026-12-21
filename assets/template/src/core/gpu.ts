import { measuring, profiler } from './profiler';
export interface Gpu {
  device: GPUDevice;
  context: GPUCanvasContext;
  format: GPUTextureFormat;
}

export async function initGpu(canvas: HTMLCanvasElement): Promise<Gpu> {
  if (!navigator.gpu) throw new Error('WebGPU is not available in this browser.');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('No suitable GPU adapter was found.');
  const requiredFeatures: GPUFeatureName[] = measuring && adapter.features.has('timestamp-query') ? ['timestamp-query'] : [];
  const device = await adapter.requestDevice({ requiredFeatures });
  profiler.init(device);
  device.lost.then(info => console.error('WebGPU device lost:', info.message));
  const context = canvas.getContext('webgpu');
  if (!context) throw new Error('Could not create a WebGPU canvas context.');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });
  return { device, context, format };
}

/** Compiles WGSL with the shared prelude and reports errors with line numbers. */
export function shaderModule(device: GPUDevice, label: string, ...sources: string[]): GPUShaderModule {
  const code = sources.join('\n');
  const module = device.createShaderModule({ label, code });
  module.getCompilationInfo().then(info => {
    for (const m of info.messages) {
      const line = code.split('\n')[m.lineNum - 1] ?? '';
      (m.type === 'error' ? console.error : console.warn)(`[${label}] ${m.type} ${m.lineNum}:${m.linePos} ${m.message}\n  ${line.trim()}`);
    }
  });
  return module;
}
