import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import CanvasKitInit from 'canvaskit-wasm';
import {glowShader} from '../src/features/voice/glow/shader.ts';

test('shared glow compiles with the Skia runtime shader compiler',async()=>{
  const require=createRequire(import.meta.url), directory=dirname(require.resolve('canvaskit-wasm'));
  const skia=await CanvasKitInit({locateFile:file=>join(directory,file)});
  let error='';const effect=skia.RuntimeEffect.Make(glowShader,message=>{error=message;});
  assert.ok(effect,error);effect.delete();
});
