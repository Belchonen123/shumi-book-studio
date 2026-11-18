// GPT Image 2 limits verified against the official image-generation guide.
export const IMAGE_REQUEST_LIMITS=Object.freeze({step:16,maxEdge:3840,minPixels:655360,maxPixels:8294400,maxAspect:3});
const up=value=>Math.ceil(value/16)*16,down=value=>Math.max(16,Math.floor(value/16)*16);
export function imageRequestResolution(book,scene,quality='draft'){
 if(!['draft','print'].includes(quality))throw new Error('Choose draft or print image quality.');
 const trim=book.format?.trim||[8.5,8.5],frame=scene?.design?.image||{w:trim[0]*72,h:trim[1]*72};
 if(![frame.w,frame.h].every(value=>typeof value==='number'&&Number.isFinite(value)&&value>0&&value<=2880))throw new Error('Correct the saved artwork frame before generating an illustration.');
 const targetWidth=Math.ceil(frame.w/72*300),targetHeight=Math.ceil(frame.h/72*300),adaptive=quality==='print'&&Boolean(book.referenceStyle||book.format?.bleed||trim[0]!==8.5||trim[1]!==8.5);
 if(!adaptive){const edge=quality==='print'?2560:1024;return {width:edge,height:edge,size:`${edge}x${edge}`,targetWidth,targetHeight,targetPpi:300,adaptive:false,capped:edge<targetWidth||edge<targetHeight};}
 // Add expendable source area when a very narrow frame exceeds the API aspect
 // limit. This preserves useful source detail for a later cover-fit crop.
 let width=up(targetWidth),height=up(targetHeight);
 if(width>height*3)height=up(width/3);if(height>width*3)width=up(height/3);
 const factor=Math.min(1,3840/Math.max(width,height),Math.sqrt(8294400/(width*height)));
 if(factor<1){width=down(width*factor);height=down(height*factor);}
 if(width>height*3)height=up(width/3);if(height>width*3)width=up(height/3);
 if(width*height<655360){const minimum=Math.sqrt(655360/(width*height));width=up(width*minimum);height=up(height*minimum);}
 return {width,height,size:`${width}x${height}`,targetWidth,targetHeight,targetPpi:300,adaptive:true,capped:width<targetWidth||height<targetHeight};
}
