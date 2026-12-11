import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.min.mjs';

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
function greedyDecode(data,frames,classes) {
  const chars=[];
  let previous=-1;
  for(let t=0;t<frames;t++){
    let best=0,bestValue=data[t*classes]??-Infinity;
    for(let c=1;c<classes;c++){
      const value=data[t*classes+c]??-Infinity;
      if(value>bestValue){bestValue=value;best=c;}
    }
    if(best!==0&&best!==previous) chars.push(String.fromCharCode(31+best));
    previous=best;
  }
  return chars.join('');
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
    const text=greedyDecode(data,out.dims[0],out.dims[2]);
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
