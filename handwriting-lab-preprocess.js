// Exact browser preprocessing port adapted from AccuScan (MIT).
const INPUT_HEIGHT=64,MAX_WIDTH=1024,WIDTH_MULTIPLE=4,CROP_PADDING=4,MIN_CONTRAST=24,INK_THRESHOLD=.5;
export function rgbaToGray(rgba,width,height){
 const out=new Uint8Array(width*height);
 for(let i=0;i<width*height;i++){
  const a=rgba[i*4+3]??0;
  const r=Math.floor(((rgba[i*4]??0)*a+255*(255-a)+127)/255);
  const g=Math.floor(((rgba[i*4+1]??0)*a+255*(255-a)+127)/255);
  const b=Math.floor(((rgba[i*4+2]??0)*a+255*(255-a)+127)/255);
  out[i]=Math.floor((r*299+g*587+b*114+500)/1000);
 }
 return {width,height,data:out};
}
function orderStatistic(hist,k){let cumulative=0;for(let v=0;v<256;v++){cumulative+=hist[v]??0;if(cumulative>k)return v;}return 255;}
function normaliseContrast(img){
 const n=img.width*img.height;if(n===0)throw new Error('The selected crop is empty.');
 const hist=new Uint32Array(256);for(let i=0;i<n;i++)hist[img.data[i]??0]+=1;
 let median=orderStatistic(hist,Math.floor((n-1)/2)),lo=0;while(hist[lo]===0)lo++;
 let hi=255;while(hist[hi]===0)hi--;
 let invert=false;
 if(median-lo<hi-median){invert=true;[median,lo]=[255-median,255-hi];}
 const paper=median,ink=lo;if(paper-ink<MIN_CONTRAST)throw new Error('Not enough contrast in the selected line. Try a clearer photo.');
 const out=new Float64Array(n),range=paper-ink;
 for(let i=0;i<n;i++){const raw=img.data[i]??0,v=invert?255-raw:raw;out[i]=Math.min(1,Math.max(0,(v-ink)/range));}
 return out;
}
function inkBounds(norm,width,height){
 let top=-1,bottom=-1,left=width,right=-1;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)if((norm[y*width+x]??1)<INK_THRESHOLD){if(top<0)top=y;bottom=y;if(x<left)left=x;if(x>right)right=x;}
 if(top<0)throw new Error('No handwriting found in the selected crop.');
 return {top,bottom,left,right};
}
function resampleWeights(src,dst){
 const scale=src/dst,support=Math.max(scale,1),rows=[];
 for(let i=0;i<dst;i++){
  const centre=(i+.5)*scale,row=new Float64Array(src);let sum=0;
  const from=Math.max(0,Math.floor(centre-support-1)),to=Math.min(src,Math.ceil(centre+support+1));
  for(let j=from;j<to;j++){const w=Math.max(0,1-Math.abs(j+.5-centre)/support);row[j]=w;sum+=w;}
  for(let j=from;j<to;j++)row[j]=(row[j]??0)/sum;
  rows.push(row);
 }
 return rows;
}
function targetWidth(height,width){const scaled=Math.floor(width*INPUT_HEIGHT/height+.5);return Math.min(MAX_WIDTH,Math.max(1,scaled));}
function paddedWidth(width){return Math.max(WIDTH_MULTIPLE,Math.ceil(width/WIDTH_MULTIPLE)*WIDTH_MULTIPLE);}
export function preprocessHandwritingLine(img){
 const norm=normaliseContrast(img),{top,bottom,left,right}=inkBounds(norm,img.width,img.height),pad=CROP_PADDING;
 const h=bottom-top+1+2*pad,w=right-left+1+2*pad,crop=new Float64Array(h*w).fill(1);
 for(let y=0;y<h;y++){const sy=top-pad+y;if(sy<0||sy>=img.height)continue;for(let x=0;x<w;x++){const sx=left-pad+x;if(sx<0||sx>=img.width)continue;crop[y*w+x]=norm[sy*img.width+sx]??1;}}
 const unclamped=Math.floor(w*INPUT_HEIGHT/h+.5),newW=targetWidth(h,w),wy=resampleWeights(h,INPUT_HEIGHT),wx=resampleWeights(w,newW);
 const vertical=new Float64Array(INPUT_HEIGHT*w);
 for(let i=0;i<INPUT_HEIGHT;i++){const row=wy[i];for(let j=0;j<h;j++){const weight=row[j]??0;if(weight===0)continue;for(let x=0;x<w;x++)vertical[i*w+x]=(vertical[i*w+x]??0)+weight*(crop[j*w+x]??1);}}
 const outW=paddedWidth(newW),data=new Float32Array(INPUT_HEIGHT*outW).fill(-1);
 for(let k=0;k<newW;k++){const row=wx[k];let from=0;while(from<w&&(row[from]??0)===0)from++;let to=w;while(to>from&&(row[to-1]??0)===0)to--;for(let i=0;i<INPUT_HEIGHT;i++){let acc=0;for(let j=from;j<to;j++)acc+=(row[j]??0)*(vertical[i*w+j]??1);data[i*outW+k]=1-2*acc;}}
 return {data,width:outW,squeezed:unclamped>MAX_WIDTH};
}
