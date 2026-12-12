import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.min.mjs';
import { beamDecode } from './handwriting-lab-decode.js?v=1';

let session = null;
const CLASSES = 96;
const HEIGHT = 64;
const post = message => self.postMessage(message);

async function init(modelUrl) {
  try {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
    post({type:'progress',message:'Downloading handwriting model (about 4.8 MB)…',progress:5});
    const response = await fetch(modelUrl, {mode:'cors',credentials:'omit',cache:'force-cache'});
    if(!response.ok) throw new Error('Model download returned HTTP '+response.status+'.');
    const bytes = new Uint8Array(await response.arrayBuffer());
    post({type:'progress',message:'Preparing on-device handwriting model…',progress:70});
    session = await ort.InferenceSession.create(bytes,{executionProviders:['wasm']});
    post({type:'ready'});
  } catch(error) {
    post({type:'init-error',message:error instanceof Error?error.message:String(error)});
  }
}
async function recognise(message) {
  if(!session) throw new Error('The handwriting model is not ready.');
  const started=performance.now();
  const tensor=new ort.Tensor('float32',message.input,[1,1,HEIGHT,message.width]);
  let out = null;
  try {
    const outputs=await session.run({image:tensor});
    out=outputs.log_probs;
    if(!out||out.dims.length!==3||out.dims[2]!==CLASSES) throw new Error('Unexpected handwriting model output shape.');
    const data=await out.getData();
    const text=beamDecode(data,out.dims[0],out.dims[2],16);
    post({type:'result',id:message.id,text,inferenceMs:performance.now()-started});
  } finally {
    if(out) out.dispose();
    tensor.dispose();
  }
}
self.onmessage=event=>{
  const m=event.data||{};
  if(m.type==='init'){void init(m.modelUrl);return;}
  if(m.type==='recognise'){
    void recognise(m).catch(error=>post({type:'error',id:m.id,message:error instanceof Error?error.message:String(error)}));
  }
};
