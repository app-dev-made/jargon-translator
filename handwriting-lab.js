import { preprocessHandwritingLine, rgbaToGray } from './handwriting-lab-preprocess.js';

const MODEL_URL = 'https://raw.githubusercontent.com/shashank11yadav/AccuScan/d0b53c9d80825a49d9c6e1519c9f433838b5bf19/web/public/models/model.onnx';
const input = document.getElementById('photo-input');
const canvas = document.getElementById('photo-canvas');
const wrap = document.getElementById('canvas-wrap');
const ctx = canvas.getContext('2d', { willReadFrequently: true });
const modelStatus = document.getElementById('model-status');
const modelStatusText = document.getElementById('model-status-text');
const modelProgress = document.getElementById('model-progress');
const recognizeButton = document.getElementById('recognize-button');
const aiRecognizeButton = document.getElementById('ai-recognize-button');
const clearButton = document.getElementById('clear-button');
const actionStatus = document.getElementById('action-status');
const output = document.getElementById('recognized-text');
const copyButton = document.getElementById('copy-button');
const aiOutput = document.getElementById('ai-recognized-text');
const aiCopyButton = document.getElementById('ai-copy-button');
let worker;
let modelReady = false;
let sourceCanvas = null;
let sourceContext = null;
let selection = null;
let dragStart = null;
let requestId = 0;

function setModelStatus(state, message, progress) {
  modelStatus.className = 'model-status ' + state;
  modelStatusText.textContent = message;
  if (Number.isFinite(progress)) modelProgress.style.width = Math.max(0, Math.min(100, progress)) + '%';
}
function redraw() {
  if (!sourceCanvas) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(sourceCanvas, 0, 0, canvas.width, canvas.height);
  if (selection) {
    ctx.fillStyle = 'rgba(15, 23, 42, .42)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const { x, y, width, height } = selection;
    ctx.drawImage(sourceCanvas, Math.floor(x), Math.floor(y), Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)), Math.floor(x), Math.floor(y), Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)));
    ctx.strokeStyle = '#f5c542';
    ctx.lineWidth = Math.max(2, canvas.width / 500);
    ctx.strokeRect(x, y, width, height);
  }
  recognizeButton.disabled = !modelReady || !selection;
  aiRecognizeButton.disabled = !selection;
  clearButton.disabled = !selection;
}
function point(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(canvas.width, (event.clientX - rect.left) * canvas.width / rect.width)),
    y: Math.max(0, Math.min(canvas.height, (event.clientY - rect.top) * canvas.height / rect.height))
  };
}
function rectBetween(a, b) {
  return { x: Math.min(a.x,b.x), y: Math.min(a.y,b.y), width: Math.abs(b.x-a.x), height: Math.abs(b.y-a.y) };
}
function cropSelection() {
  if (!selection || !sourceContext) throw new Error('Select one line first.');
  const {x,y,width,height}=selection;
  const crop=sourceContext.getImageData(Math.floor(x),Math.floor(y),Math.max(1,Math.floor(width)),Math.max(1,Math.floor(height)));
  return rgbaToGray(crop.data,crop.width,crop.height);
}

worker = new Worker('./handwriting-lab-worker.js?v=1', { type: 'module' });
worker.onmessage = event => {
  const m = event.data || {};
  if (m.type === 'progress') {
    setModelStatus('loading', m.message, m.progress);
  } else if (m.type === 'ready') {
    modelReady = true;
    setModelStatus('ready', 'Handwriting model ready on this device.', 100);
    recognizeButton.disabled = !selection;
    aiRecognizeButton.disabled = !selection;
  } else if (m.type === 'init-error') {
    modelReady = false;
    setModelStatus('error', 'Could not load the handwriting model: ' + m.message, 0);
  } else if (m.type === 'result' && m.id === requestId) {
    output.value = m.text;
    copyButton.disabled = !m.text;
    actionStatus.textContent = 'Draft transcription generated in ' + Math.round(m.inferenceMs) + ' ms. It has not been verified; compare every word with the photo.';
    recognizeButton.disabled = !selection;
    aiRecognizeButton.disabled = !selection;
  } else if (m.type === 'error' && m.id === requestId) {
    actionStatus.textContent = 'Recognition failed: ' + m.message;
    recognizeButton.disabled = !selection;
  }
};
worker.onerror = () => setModelStatus('error', 'The local recognition worker could not start. Reload and try again.', 0);
worker.postMessage({ type: 'init', modelUrl: MODEL_URL });

input.addEventListener('change', async () => {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (file.size <= 0 || file.size > 15 * 1024 * 1024) {
    actionStatus.textContent = 'Choose a non-empty image smaller than 15 MB.';
    return;
  }
  if (!['image/jpeg','image/png','image/webp'].includes(file.type)) {
    actionStatus.textContent = 'Choose a JPEG, PNG, or WebP image.';
    return;
  }
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    if (bitmap.width * bitmap.height > 50_000_000) {
      bitmap.close();
      throw new Error('This image is larger than 50 megapixels. Choose a smaller image.');
    }
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const scaled = document.createElement('canvas');
    scaled.width = w; scaled.height = h;
    scaled.getContext('2d').drawImage(bitmap,0,0,w,h);
    bitmap.close();
    sourceCanvas = scaled;
    sourceContext = scaled.getContext('2d', { willReadFrequently: true });
    canvas.width = w; canvas.height = h;
    selection = null;
    output.value = '';
    copyButton.disabled = true;
    wrap.hidden = false;
    actionStatus.textContent = 'Photo opened locally. Drag around one handwritten line.';
    redraw();
  } catch (error) {
    actionStatus.textContent = error instanceof Error ? error.message : 'Could not open that photo.';
  }
});

canvas.addEventListener('pointerdown', event => {
  if (!sourceCanvas) return;
  canvas.setPointerCapture(event.pointerId);
  dragStart = point(event);
  selection = null;
  redraw();
});
canvas.addEventListener('pointermove', event => {
  if (!dragStart) return;
  selection = rectBetween(dragStart, point(event));
  redraw();
});
canvas.addEventListener('pointerup', event => {
  if (!dragStart) return;
  selection = rectBetween(dragStart, point(event));
  dragStart = null;
  const {width,height}=selection;
  if(width<16||height<8){selection=null;actionStatus.textContent='Selection is too small. Draw a larger box around one line.';}
  else if(width/height>32||height/width>2){selection=null;actionStatus.textContent='Select one line only. Make the box shorter and wider.';}
  else actionStatus.textContent='Line selected. Select Recognize selected line.';
  redraw();
});
canvas.addEventListener('pointercancel',()=>{dragStart=null;});


aiRecognizeButton.addEventListener('click', async () => {
  if (!selection || !sourceCanvas) return;
  aiRecognizeButton.disabled = true;
  recognizeButton.disabled = true;
  actionStatus.textContent = 'Preparing only the selected line for the optional Gemini second reading…';
  try {
    const { x, y, width, height } = selection;
    const crop = document.createElement('canvas');
    crop.width = Math.max(1, Math.floor(width));
    crop.height = Math.max(1, Math.floor(height));
    crop.getContext('2d').drawImage(
      sourceCanvas,
      Math.floor(x), Math.floor(y), crop.width, crop.height,
      0, 0, crop.width, crop.height
    );
    let blob = await new Promise((resolve, reject) => {
      crop.toBlob(value => value ? resolve(value) : reject(new Error('Could not prepare the selected line image.')), 'image/jpeg', 0.88);
    });
    if (blob.size > 2300000) {
      const scale = Math.sqrt(1800000 / blob.size);
      const smaller = document.createElement('canvas');
      smaller.width = Math.max(1, Math.floor(crop.width * scale));
      smaller.height = Math.max(1, Math.floor(crop.height * scale));
      smaller.getContext('2d').drawImage(crop, 0, 0, smaller.width, smaller.height);
      blob = await new Promise((resolve, reject) => {
        smaller.toBlob(value => value ? resolve(value) : reject(new Error('Could not compress the selected line image.')), 'image/jpeg', 0.82);
      });
    }
    if (blob.size > 2300000) throw new Error('The selected line is too large to send. Select a smaller crop.');
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Could not read the selected line image.'));
      reader.readAsDataURL(blob);
    });
    const base64 = String(dataUrl).split(',')[1];
    if (!base64) throw new Error('Could not prepare the selected line image.');
    actionStatus.textContent = 'Sending the selected line to Google Gemini for a second reading…';
    const response = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handwritingOcrApproved: true,
        handwritingImage: { mimeType: 'image/jpeg', data: base64 }
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Gemini transcription could not be completed.');
    const transcription = result.candidates?.[0]?.content?.parts
      ?.map(part => typeof part.text === 'string' ? part.text : '')
      .join('').trim();
    if (!transcription) throw new Error('Gemini did not return a readable transcription.');
    aiOutput.value = transcription;
    aiCopyButton.disabled = false;
    actionStatus.textContent = 'Gemini produced a second-reading draft below. Compare both drafts with the original photo; either can be wrong.';
  } catch (error) {
    actionStatus.textContent = (error instanceof Error ? error.message : 'Gemini transcription failed.') +
      ' Your previous local transcription has been kept.';
  } finally {
    aiRecognizeButton.disabled = !selection;
    recognizeButton.disabled = !modelReady || !selection;
  }
});

recognizeButton.addEventListener('click', () => {
  if (!modelReady || !selection) return;
  try {
    const image = cropSelection();
    const prepared = preprocessHandwritingLine(image);
    requestId += 1;
    recognizeButton.disabled = true;
    actionStatus.textContent = 'Recognizing locally…';
    worker.postMessage({type:'recognise',id:requestId,input:prepared.data,width:prepared.width},[prepared.data.buffer]);
  } catch (error) {
    actionStatus.textContent = error instanceof Error ? error.message : 'Could not prepare that line.';
    recognizeButton.disabled = !selection;
  }
});
clearButton.addEventListener('click',()=>{selection=null;actionStatus.textContent='Selection cleared.';redraw();});
aiCopyButton.addEventListener('click',async()=>{
  try{await navigator.clipboard.writeText(aiOutput.value);actionStatus.textContent='Gemini transcription copied. Check it against the original photo.';}
  catch(_){aiOutput.focus();aiOutput.select();actionStatus.textContent='Select the Gemini transcription and copy it manually.';}
});
copyButton.addEventListener('click',async()=>{
  try{await navigator.clipboard.writeText(output.value);actionStatus.textContent='Corrected text copied.';}
  catch(_){output.focus();output.select();actionStatus.textContent='Select the text and copy it manually.';}
});
