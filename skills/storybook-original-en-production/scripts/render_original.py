#!/usr/bin/env python3
"""Offline, private, input-verified Zayn Storybook batch renderer.
No API clients, secrets, network or publication actions.
"""
import argparse, hashlib, json, math, os, pathlib, re, shutil, subprocess, sys, tempfile, time, unicodedata, zipfile
from collections import Counter
from PIL import Image, ImageDraw
from pocketsphinx import Decoder

VERSION="zayn-original-renderer-1.0.0"; FPS=24
SHA_RE=re.compile(r"^[0-9a-f]{64}$")
SLUG_RE=re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
WORD_RE=re.compile(r"[a-z]+(?:'[a-z]+)?")
CUSTOM_PRON={}
class Invalid(Exception):pass

def require(test,msg):
    if not test:raise Invalid(msg)
def sha(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for b in iter(lambda:f.read(1<<20),b''):h.update(b)
    return h.hexdigest()
def digest(s):return hashlib.sha256(s.encode('utf-8')).hexdigest()
def canon(s):
    return ' '.join(unicodedata.normalize('NFC',s).replace('’',"'").replace('“','"').replace('”','"').split())
def words(s):return WORD_RE.findall(canon(s).lower())
def jsonfile(p):
    require(p.stat().st_size<64*1024*1024,f"JSON too large: {p.name}")
    return json.loads(p.read_text(encoding='utf-8'))
def writejson(p,obj):p.write_text(json.dumps(obj,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
def contained(root,name):
    require(isinstance(name,str) and name and '\\' not in name and not pathlib.PurePosixPath(name).is_absolute(),f"Unsafe path {name!r}")
    q=root/name
    require(q.resolve().is_relative_to(root.resolve()) and q.is_file() and not q.is_symlink(),f"Missing/unsafe file: {name}")
    return q

def editorial(master):
    m=jsonfile(master)
    require(m.get('schemaVersion')=='zayn-original-editorial-1.0',"Unexpected editorial schema")
    episodes={}
    for sr in m['series']:
        for ep in sr['episodes']:
            slug=ep['slug'];require(SLUG_RE.fullmatch(slug) and slug not in episodes,"Bad/duplicate slug")
            scenes=ep['scenes'];require(len(scenes)==8 and [x['number'] for x in scenes]==list(range(1,9)),f"{slug}: invalid scenes")
            texts=[x['narration']['en'] for x in scenes];require(all(isinstance(t,str) and len(t)>10 for t in texts),f"{slug}: empty scene")
            require(ep.get('madeForKids') is True,f"{slug}: kids status not true")
            teaser=ep.get('teaser',{}).get('narration',{}).get('en','');require(isinstance(teaser,str),f"{slug}: invalid teaser")
            episodes[slug]={'slug':slug,'date':ep['date'],'title':ep['titles']['en'],'series':sr['series'],'scenes':texts,'teaser':teaser}
    require(bool(episodes),"Expected at least one unique episode")
    return dict(sorted(episodes.items(),key=lambda kv:kv[1]['date']))
def storytext(ep):return '  '.join(ep['scenes'])
def scriptsha(ep):return digest(canon(storytext(ep)))
def teaser_sha(ep):return digest(canon(ep['teaser']))

def plan(ep):
    return {'schema':'zayn-batch-input-1.0','slug':ep['slug'],'language':'en','date':ep['date'],'scriptSha256':scriptsha(ep),
      'audio':{'path':'narration_en.mp3','sha256':None,'provider':'ElevenLabs','generationId':None,'receipt':None,
      'voiceId':'OZ0L6eISlOejga3XjDFt','modelId':'eleven_flash_v2_5','paidCommercialLicenseConfirmed':False,'exactTranscriptConfirmed':False},
      'alignment':None,
      'art':{'provenance':'Original custom illustrations for Zayn Storybook; no protected material or lettering','originalArtConfirmed':False,
      'scenes':[{'number':i,'path':f'scene_{i:02d}.png','sha256':None} for i in range(1,9)]},
      'teaser':None,'releaseStatus':'private-review-only'}

def probe(path):
    p=subprocess.run(['ffprobe','-v','error','-show_entries','stream=codec_name,codec_type,width,height,r_frame_rate,duration,sample_rate,channels,nb_frames:format=duration,size','-of','json',str(path)],capture_output=True,text=True,check=True)
    return json.loads(p.stdout)
def ff(*args,cwd=None):
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-nostdin','-y',*map(str,args)],check=True,cwd=cwd)
def decode(path):
    ff('-xerror','-i',path,'-f','null','-')
def check_hash(p,expected):
    require(isinstance(expected,str) and SHA_RE.fullmatch(expected),f"Missing checksum: {p.name}")
    actual=sha(p);require(actual==expected,f"Hash mismatch: {p.name}");return actual
def validate_audio(path,min_seconds=8):
    spec=probe(path);ss=spec.get('streams',[])
    aud=[s for s in ss if s['codec_type']=='audio']
    require(len(aud)==1 and len(ss)==1 and aud[0]['codec_name'] in {'mp3','pcm_s16le','aac','flac'},f"Invalid narration stream: {path.name}")
    duration=float(spec['format']['duration'])
    require(min_seconds<=duration<=600,f"Unexpected narration duration {duration:.2f}s")
    decode(path)
    return duration
def validate_art(path):
    require(path.suffix.lower()=='.png',f"PNG artwork required: {path.name}")
    with Image.open(path) as im:
        require(im.format=='PNG' and im.width*9==im.height*16 and 1600<=im.width<=3840 and im.mode in ('RGB','RGBA','P'),f"Bad scene plate: {path.name}")
        im.verify()
    with Image.open(path) as im:im.load()

def provider_alignment(path,expected,duration):
    doc=jsonfile(path);a=doc.get('alignment',doc)
    require(isinstance(a,dict),"Invalid provider alignment")
    chars=a.get('characters');st=a.get('character_start_times_seconds');en=a.get('character_end_times_seconds')
    require(isinstance(chars,list) and isinstance(st,list) and isinstance(en,list) and len(chars)==len(st)==len(en) and len(chars)>0,"Malformed character alignment")
    require(all(isinstance(c,str) and len(c)==1 for c in chars),"Bad alignment characters")
    txt=''.join(chars)
    require(canon(txt)==canon(expected),"Provider alignment transcript differs")
    require(all(isinstance(x,(int,float)) and not isinstance(x,bool) and math.isfinite(x) for x in st+en),"Nonfinite alignment timestamp")
    require(all(0<=s<=e<=duration+.5 for s,e in zip(st,en)) and all(st[i]<=st[i+1]+.01 and en[i]<=en[i+1]+.01 for i in range(len(st)-1)),"Invalid timing order or duration")
    tokens=re.finditer(r"[A-Za-z]+(?:['’][A-Za-z]+)?",txt)
    result=[(canon(x.group(0)).lower(),st[x.start()],en[x.end()-1]) for x in tokens]
    require([x[0] for x in result]==words(expected),"Provider word mapping mismatch")
    return result

def validate(ep,indir):
    require(indir.is_dir(),"Input folder absent")
    mp=contained(indir,'input-manifest.json');m=jsonfile(mp)
    require(m.get('schema')=='zayn-batch-input-1.0' and m.get('slug')==ep['slug'] and m.get('language')=='en' and m.get('date')==ep['date'],"Input manifest identity mismatch")
    require(m.get('scriptSha256')==scriptsha(ep),"Script digest mismatch")
    require(m.get('releaseStatus')=='private-review-only',"Expected private-review-only")
    a=m['audio'];require(a.get('provider')=='ElevenLabs' and a.get('voiceId')=='OZ0L6eISlOejga3XjDFt' and a.get('modelId')=='eleven_flash_v2_5',"Unverified voice/model")
    require(a.get('paidCommercialLicenseConfirmed') is True and a.get('exactTranscriptConfirmed') is True,"Missing audio authority/provenance checks")
    audio=contained(indir,a['path']);check_hash(audio,a.get('sha256'));dur=validate_audio(audio,60)
    require(70<=len(words(storytext(ep)))/dur*60<=220,"Unexpected raw narration pace")
    align=m.get('alignment');provider=None;ap=None
    if align:
        ap=contained(indir,align['path']);check_hash(ap,align.get('sha256'));provider=provider_alignment(ap,storytext(ep),dur)
    receipt=a.get('receipt')
    if receipt:
        rp=contained(indir,receipt['path']);check_hash(rp,receipt.get('sha256'));proof=jsonfile(rp)
        exact_api_text='\n\n'.join(ep['scenes'])
        require(proof.get('slug')==ep['slug'] and proof.get('text_sha256')==digest(exact_api_text),"Receipt transcript/slug mismatch")
        require(proof.get('audio_sha256')==a['sha256'] and proof.get('model_id')==a['modelId'] and proof.get('voice_id')==a['voiceId'],"Receipt audio/voice/model mismatch")
        require(ap is not None and proof.get('alignment_sha256')==sha(ap),"Receipt alignment hash mismatch")
        ad=jsonfile(ap)
        require(ad.get('slug')==ep['slug'] and ad.get('text')==exact_api_text and ad.get('scene_texts')==ep['scenes'] and ad.get('audio_sha256')==a['sha256'] and ad.get('model_id')==a['modelId'] and ad.get('voice_id')==a['voiceId'],"Alignment file identity mismatch")
        estimated=math.ceil(len(exact_api_text)*.5);used=proof.get('account_usage_delta');balance=proof.get('included_balance_after')
        require(proof.get('estimated_credits')==estimated and type(used) is int and 0<=used<=estimated and type(balance) is int and balance>=5000,"Included credit receipt mismatch")
    else:
        require(isinstance(a.get('generationId'),str) and a['generationId'],"Missing actual History generation ID or API receipt")
    art=m['art'];require(art.get('originalArtConfirmed') is True and isinstance(art.get('provenance'),str) and art['provenance'].strip(),"Missing art authority/provenance")
    entries=art['scenes'];require([x['number'] for x in entries]==list(range(1,9)),"Exactly 8 numbered plates")
    plates=[]
    for e in entries:
        path=contained(indir,e['path']);check_hash(path,e.get('sha256'));validate_art(path);plates.append(path)
    require(len({sha(p) for p in plates})==8,"Duplicate scene plate bytes")
    # Teaser text is separate in editorial data. Do not infer or synthesize.
    teaser=m.get('teaser')
    if teaser is not None:
        require(bool(ep['teaser']),"No editorial teaser script")
        require(teaser.get('scriptSha256')==teaser_sha(ep),"Teaser script digest mismatch")
        require(teaser.get('exactTranscriptConfirmed') is True,"Unverified teaser narration")
        tp=contained(indir,teaser['path']);check_hash(tp,teaser.get('sha256'));validate_audio(tp)
        require(sha(tp)!=sha(audio),"Full narration cannot be relabeled as teaser")
        require(teaser.get('paidCommercialLicenseConfirmed') is True,"Unverified teaser license")
        # Dedicated vertical art/import isn't authorized in this batch; preserve explicit input but skip render for manual mapping.
    input_id=digest(VERSION+'\n'+sha(pathlib.Path(__file__))+'\n'+sha(mp)+'\n'+scriptsha(ep)+'\n'+digest(json.dumps(CUSTOM_PRON,sort_keys=True)))
    return m,audio,dur,plates,provider,input_id

def local_align(path,expected):
    tokens=words(expected);d=Decoder(loglevel='ERROR',beam=1e-60,wbeam=1e-40)
    for w,p in CUSTOM_PRON.items():
        if d.lookup_word(w) is None:d.add_word(w,p,False)
    oov={w for w in tokens if d.lookup_word(w) is None};require(not oov,f"Pronunciation dictionary needs: {oov}")
    raw=subprocess.check_output(['ffmpeg','-v','error','-nostdin','-i',str(path),'-vn','-ar','16000','-ac','1','-f','s16le','-'])
    duration=len(raw)/32000
    d.set_align_text(' '.join(tokens));d.start_utt();d.process_raw(raw,full_utt=True);d.end_utt()
    result=[(re.sub(r"\(\d+\)$","",w.word),w.start_frame/100,(w.end_frame+1)/100) for w in d.seg() if not w.word.startswith(('<','['))]
    require([w[0] for w in result]==tokens,"Forced alignment did not cover exact script")
    require(0<=result[0][1]<4 and duration-result[-1][2]<4 and result[-1][2]<=duration+.25,"Alignment end mismatch")
    require(all(.015<=b-a<=2.8 for _,a,b in result),"Abnormal aligned word duration")
    return duration,result

def chunks(text):
    import textwrap
    out=[]
    for sent in re.split(r'(?<=[.!?])\s+',text.strip()):
        if not sent:continue
        ws=sent.split();i=0
        while i<len(ws):
            j=i
            while j<len(ws) and j-i<15 and len(' '.join(ws[i:j+1]))<=88 and len(textwrap.wrap(' '.join(ws[i:j+1]),width=47,break_long_words=False,break_on_hyphens=False))<=2:j+=1
            if j==i:j+=1
            if j<len(ws):
                breaks=[k for k in range(i+5,j) if ws[k-1].endswith((',', ';', ':','—'))]
                if breaks:j=breaks[-1]
            if 0<len(ws)-j<3 and j-i>6:j-=3-(len(ws)-j)
            out.append(' '.join(ws[i:j]));i=j
    return out

def captions(ep,result,duration):
    k=0;groups=[];starts=[]
    for txt in ep['scenes']:
        starts.append(result[k][1]);cs=[]
        for phrase in chunks(txt):
            n=len(words(phrase));seg=result[k:k+n];require(n>0 and [x[0] for x in seg]==words(phrase),"Caption word mapping mismatch")
            cs.append((seg[0][1],seg[-1][2],phrase));k+=n
        groups.append(cs)
    require(k==len(result),"Subtitle word coverage mismatch")
    boundaries=[0]+[round((groups[i-1][-1][1]+starts[i])*FPS/2)/FPS for i in range(1,8)]+[math.ceil(duration*FPS)/FPS]
    require(all(b-a>=3 for a,b in zip(boundaries,boundaries[1:])),"Invalid scene durations")
    for i,cs in enumerate(groups):
        require(all(boundaries[i]-.05<=a<b<=boundaries[i+1]+.08 for a,b,_ in cs),f"Scene {i+1} cue mismatch")
        require(all(a>=prev_b-.025 for (_,prev_b,_),(a,_,_) in zip(cs,cs[1:])),"Overlapping captions")
    return groups,boundaries

def cue_time(s):
    x=round(max(0,s)*100);return f'{x//360000}:{x//6000%60:02}:{x//100%60:02}.{x%100:02}'
def srt_time(s):
    x=round(max(0,s)*1000);return f'{x//3600000:02}:{x//60000%60:02}:{x//1000%60:02},{x%1000:03}'
def ass(cues,path,title=None):
    import textwrap
    header="""[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 2
ScaledBorderAndShadow: yes
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,DejaVu Sans,48,&H00F9F7F1,&H00000000,&H00332A28,&H40241518,-1,0,0,0,100,100,0,0,3,14,0,2,120,120,68,1
Style: Title,DejaVu Sans,54,&H00414C32,&H00000000,&H00D2EBF6,&H00000000,-1,0,0,0,100,100,0,0,3,12,0,8,100,100,45,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    def safe(t):return t.replace('{','(').replace('}',')').replace('\\','')
    lines=[header]
    if title:lines.append(f'Dialogue: 1,0:00:00.00,0:00:02.60,Title,,0,0,0,,{safe(title)}\n')
    for a,b,t in cues:
        wrapped=textwrap.wrap(safe(t),width=47,break_long_words=False,break_on_hyphens=False)
        require(len(wrapped)<=2 and all(len(x)<=52 for x in wrapped),"Subtitle too wide")
        joined='\\N'.join(wrapped)
        lines.append(f'Dialogue: 0,{cue_time(a)},{cue_time(b)},Caption,,0,0,0,,{joined}\n')
    path.write_text(''.join(lines),encoding='utf-8')

def loudness(path,prefix=''):
    flt=(prefix+',' if prefix else '')+'loudnorm=I=-17:LRA=7:TP=-2:print_format=json'
    proc=subprocess.run(['ffmpeg','-hide_banner','-nostdin','-i',str(path),'-vn','-af',flt,'-f','null','-'],capture_output=True,text=True,check=True)
    payload=proc.stderr[proc.stderr.rfind('{'):proc.stderr.rfind('}')+1]
    stats=json.loads(payload)
    result={k:float(stats[k]) for k in ['input_i','input_tp','input_lra','input_thresh','output_i','output_tp','output_lra','output_thresh','target_offset']}
    require(all(math.isfinite(n) for n in result.values()),"Invalid or silent loudness measurement")
    return result
def check_loudness(path):
    stats=loudness(path)
    require(-19.5<=stats['input_i']<=-14.5 and stats['input_tp']<=-1.0,
        f"Decoded audio needs loudness review: {stats['input_i']:.2f} LUFS, {stats['input_tp']:.2f} dBTP")
    return {'integratedLUFS':stats['input_i'],'truePeakDbTP':stats['input_tp'],'loudnessRangeLU':stats['input_lra']}

def prepare_audio(raw,work,ep,rawduration):
    wpm=len(words(storytext(ep)))*60/rawduration
    tempo=min(1.0,max(.74,round(131/wpm,2)))
    # Measure each individual pitch-preserving adjusted audio track, then pass exact
    # measurements to dynamic normalization, using the approved pilot targets.
    pre=loudness(raw,prefix=f'atempo={tempo}')
    recipe=(f'atempo={tempo},loudnorm=I=-17:LRA=7:TP=-2:measured_I={pre["input_i"]}:'
        f'measured_TP={pre["input_tp"]}:measured_LRA={pre["input_lra"]}:measured_thresh={pre["input_thresh"]}:'
        f'offset={pre["target_offset"]}:linear=false')
    out=work/'narration-master.wav'
    ff('-i',raw,'-af',recipe,'-ar','48000','-ac',1,'-c:a','pcm_s16le',out)
    duration=float(probe(out)['format']['duration'])
    speed=len(words(storytext(ep)))*60/duration
    require(95<=speed<=150,f"Adjusted pace {speed:.1f} wpm needs review")
    normalized=check_loudness(out)
    ff('-i',out,'-c:a','libmp3lame','-b:a','160k',work/'narration-en.mp3')
    mp3=check_loudness(work/'narration-en.mp3')
    return out,duration,tempo,speed,{'sourceAfterTempo':pre,'normalizedWav':normalized,'normalizedMP3':mp3}

def safe_verify(out,input_id):
    m=jsonfile(out/'result-manifest.json')
    require(m.get('schema')=='zayn-batch-result-1.0' and m.get('status')=='READY_FOR_PRIVATE_QA' and m.get('inputId')==input_id,
        "Existing output differs; refusing overwrite (use a new output root)")
    artifacts=m.get('artifacts')
    require(isinstance(artifacts,dict) and set(artifacts)=={'main-en-1080p.mp4','narration-en.mp3','captions-en.srt','alignment-en.json','qa-contact-sheet.jpg'},"Result artifact list invalid")
    for name,h in artifacts.items():check_hash(contained(out,name),h)
    verify_video(out/'main-en-1080p.mp4',m['durationSeconds']);check_loudness(out/'main-en-1080p.mp4')
    validate_audio(out/'narration-en.mp3')
    return m

def verify_video(path,expected):
    p=probe(path);s=p['streams'];require(len(s)==2,"Expected one video + one audio stream")
    video=[x for x in s if x['codec_type']=='video'];audio=[x for x in s if x['codec_type']=='audio']
    require(len(video)==len(audio)==1,"Missing one video/audio stream")
    v=video[0];a=audio[0]
    require(v['codec_name']=='h264' and v['width']==1920 and v['height']==1080 and v['r_frame_rate']=='24/1',"Incorrect video profile")
    require(a['codec_name']=='aac' and a['sample_rate']=='48000' and a['channels']==1,"Incorrect narration profile")
    require(abs(float(p['format']['duration'])-expected)<.12 and abs(float(v['duration'])-float(a['duration']))<.12,"Audio/video duration mismatch")
    decode(path)
    return p

def render(ep,indir,outroot):
    m,audio,rawduration,plates,provider,input_id=validate(ep,indir)
    dest=outroot/ep['slug'];outroot.mkdir(parents=True,exist_ok=True)
    if dest.exists():
        result=safe_verify(dest,input_id);return 'SKIPPED_VERIFIED',result
    lock=outroot/f".{ep['slug']}.lock"
    try:lock.mkdir()
    except FileExistsError:raise Invalid(f"Episode lock already exists: {lock.name}; inspect previous run; no duplicate started")
    work=None
    try:
        require(not dest.exists(),"Output appeared concurrently")
        work=pathlib.Path(tempfile.mkdtemp(prefix=f".{ep['slug']}-staging-",dir=outroot))
        master,audio_duration,tempo,wpm,loudness_metrics=prepare_audio(audio,work,ep,rawduration)
        duration,aligned=local_align(master,storytext(ep));require(abs(duration-audio_duration)<.1,"Adjusted audio decode mismatch")
        # Provider character timestamps are raw. Validate and compare after global tempo scaling;
        # use forced alignment against actual processed audio (atempo is not perfectly linear).
        match=None
        if provider:
            ratio=duration/rawduration
            diffs=sorted(abs(a[1]-b[1]*ratio) for a,b in zip(aligned,provider))
            match={'medianAbsStartDifferenceSeconds':diffs[len(diffs)//2],'p95AbsStartDifferenceSeconds':diffs[int(.95*(len(diffs)-1))]}
            require(match['medianAbsStartDifferenceSeconds']<=.7 and match['p95AbsStartDifferenceSeconds']<=2.0,"Provider/local alignment diverges; manual alignment review needed")
        cues,bounds=captions(ep,aligned,duration)
        clips=[];scene_ledger=[];samples=[]
        for i,(plate,cs) in enumerate(zip(plates,cues),1):
            lo,hi=bounds[i-1:i+1];n=round((hi-lo)*FPS)
            ass([(max(0,a-lo),min(hi-lo,b-lo),t) for a,b,t in cs],work/f'scene_{i:02}.ass',ep['title'].split(' | ')[0] if i==1 else None)
            clip=work/f'scene_{i:02}.mp4'
            vf=f"scale=3840:2160,zoompan=z='min(zoom+0.00007,1.017)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=1920x1080:fps={FPS},ass=scene_{i:02}.ass"
            ff('-loop','1','-framerate',FPS,'-i',plate.resolve(),'-frames:v',n,'-vf',vf,'-an','-c:v','libx264','-preset','veryfast','-crf','21','-pix_fmt','yuv420p','-threads','2',clip,cwd=work)
            clips.append(clip);scene_ledger.append({'number':i,'startSeconds':lo,'endSeconds':hi,'plateSha256':sha(plate),'captions':cs})
        concat=work/'concat.txt';concat.write_text(''.join(f"file '{p.name}'\n" for p in clips))
        visual=work/'visual.mp4';ff('-f','concat','-safe',0,'-i',concat,'-c','copy',visual)
        main=work/'main-en-1080p.mp4'
        ff('-i',visual,'-i',master,'-map','0:v:0','-map','1:a:0','-c:v','copy','-af','apad','-c:a','aac','-b:a','160k','-ar','48000','-ac','1','-t',bounds[-1],'-movflags','+faststart',main)
        quality=verify_video(main,bounds[-1]);loudness_metrics["finalDecodedAAC"]=check_loudness(main)
        validate_audio(work/'narration-en.mp3')
        entire=[x for cs in cues for x in cs]
        require(words(' '.join(z[2] for z in entire))==words(storytext(ep)),"Rendered captions differ from editorial text")
        (work/'captions-en.srt').write_text(''.join(f'{i}\n{srt_time(a)} --> {srt_time(b)}\n{t}\n\n' for i,(a,b,t) in enumerate(entire,1)),encoding='utf-8')
        writejson(work/'alignment-en.json',{'method':'offline PocketSphinx 5.0.4 forced alignment; word-time estimates against processed audio','providerAlignmentCrosscheck':match,'wordTimes':aligned,'sceneLedger':scene_ledger})
        # Read-only contact sheet samples one active phrase in each of 8 scenes. Human visual review remains required.
        sheet=Image.new('RGB',(1280,1568),(25,29,32));draw=ImageDraw.Draw(sheet)
        for i,cs in enumerate(cues,1):
            a,b,t=cs[min(1,len(cs)-1)];ts=(a+b)/2
            frame=work/f'qa-{i:02}.jpg';ff('-ss',ts,'-i',main,'-frames:v',1,'-q:v',2,frame)
            with Image.open(frame) as im:img=im.convert('RGB').resize((640,360),Image.Resampling.LANCZOS)
            x=((i-1)%2)*640;y=((i-1)//2)*392
            sheet.paste(img,(x,y));draw.text((x+8,y+367),f"Scene {i:02} / {ts:.2f}s",fill='white')
        sheet.save(work/'qa-contact-sheet.jpg',quality=91)
        # Master teaser rewrites were verified not contiguous excerpts. No silent alternate version,
        # no new voices, no auto-cropping that could clip character art. Report blocker explicitly.
        teaser_status='SKIPPED_NO_EXACT_TEASER_AUDIO'
        if m.get('teaser') is not None:teaser_status='SKIPPED_SEPARATE_VERTICAL_ART_MAPPING_REQUIRED'
        elif ep['teaser'] and canon(ep['teaser']) in canon(storytext(ep)):teaser_status='SKIPPED_VERTICAL_FOCAL_CROP_REVIEW_REQUIRED'
        artifacts={name:sha(work/name) for name in ('main-en-1080p.mp4','narration-en.mp3','captions-en.srt','alignment-en.json','qa-contact-sheet.jpg')}
        result={'schema':'zayn-batch-result-1.0','status':'READY_FOR_PRIVATE_QA','slug':ep['slug'],'date':ep['date'],'language':'en',
            'inputId':input_id,'scriptSha256':scriptsha(ep),'durationSeconds':bounds[-1],'words':len(words(storytext(ep))),
            'captionCount':len(entire),'sceneCount':8,'music':None,'madeForKids':True,'rawNarrationSha256':m['audio']['sha256'],
            'rawDurationSeconds':rawduration,'tempo':tempo,'wordsPerMinute':wpm,'audioProvenance':m['audio'],'artProvenance':m['art'],
            'providerAlignmentCrosscheck':match,'loudness':loudness_metrics,'teaser':teaser_status,'technicalDecode':'passed','humanVisualAndListeningQA':'pending; review contact sheet and final video',
            'notes':'Private draft only, no production/export or publication actions','artifacts':artifacts,'media':quality}
        writejson(work/'result-manifest.json',result)
        # Only place verified deliverables in final destination, not partial encodes.
        final_stage=work/'deliverables';final_stage.mkdir()
        for name in list(artifacts)+['result-manifest.json']:os.replace(work/name,final_stage/name)
        require(not dest.exists(),"Final folder appeared concurrently; refusing overwrite")
        os.rename(final_stage,dest)
        # Remove only intermediate files belonging to this newly created work directory.
        shutil.rmtree(work)
        return 'RENDERED',result
    except Exception:
        if work and work.exists():print(f"Preserved failed local staging: {work}",file=sys.stderr)
        raise
    finally:
        lock.rmdir()

def cli():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--master',required=True,type=pathlib.Path);ap.add_argument('--inputs',required=True,type=pathlib.Path)
    ap.add_argument('--outputs',type=pathlib.Path,default=pathlib.Path('batch-outputs'))
    ap.add_argument('--episode',action='append',help='Exact editorial slug; repeatable')
    ap.add_argument('--skip-episode',action='append',default=[],help='Exclude this exact slug from a private batch; repeatable')
    ap.add_argument('--pronunciations',type=pathlib.Path,help='Optional private JSON mapping new words to ARPABET pronunciation strings')
    ap.add_argument('command',choices=['plan','validate','render'])
    args=ap.parse_args();eps=editorial(args.master)
    require(not (args.episode and args.skip_episode),"Choose explicit episodes or exclusions")
    require(all(x in eps for x in args.skip_episode),"Unknown excluded slug")
    if args.pronunciations:
        supplied=jsonfile(args.pronunciations)
        require(isinstance(supplied,dict) and len(supplied)<=1000 and all(isinstance(k,str) and WORD_RE.fullmatch(k) and isinstance(v,str) and re.fullmatch(r"[A-Z0-9 ]{1,200}",v) for k,v in supplied.items()),"Invalid private pronunciation dictionary")
        CUSTOM_PRON.update(supplied)
    selected=args.episode or [x for x in eps if x not in args.skip_episode]
    require(bool(selected),"No episodes selected")
    require(len(set(selected))==len(selected) and all(x in eps for x in selected),"Unknown or duplicate episode selection")
    # No output paths outside explicit roots; do not follow symlinked slug directories.
    require(args.inputs.resolve()!=args.outputs.resolve(),"Input/output roots must differ")
    outs=args.outputs.resolve();ins=args.inputs.resolve();summary=[]
    # Reject exact reuse of narration/generation or scene bytes across episode manifests.
    # This checks manifests only; actual checksums are independently verified per episode.
    collision_keys={}
    for slug in selected:
        manifest=ins/slug/'input-manifest.json'
        if not manifest.is_file() or manifest.is_symlink():continue
        try:
            raw=jsonfile(manifest)
            refs=[('generation',raw['audio'].get('generationId')),('audio',raw['audio'].get('sha256'))]
            refs.extend(('plate',p.get('sha256')) for p in raw['art']['scenes'])
            for kind,key in refs:
                if isinstance(key,str) and key:collision_keys.setdefault((kind,key),set()).add(slug)
        except (KeyError,TypeError,ValueError,OSError):pass
    collisions={}
    for (kind,key),slugs in collision_keys.items():
        if len(slugs)>1:
            for slug in slugs:collisions.setdefault(slug,[]).append(f"{kind} reused by {', '.join(sorted(slugs))}")
    for slug in selected:
        e=eps[slug];d=ins/slug
        try:
            require(not d.is_symlink(),"Refusing symlinked episode directory")
            require(slug not in collisions,"Duplicate inputs: "+"; ".join(collisions.get(slug,[])))
            if args.command=='plan':
                d.mkdir(parents=True,exist_ok=True);target=d/'input-manifest.template.json'
                if not target.exists():writejson(target,plan(e))
                item={'slug':slug,'status':'TEMPLATE_READY','scriptSha256':scriptsha(e),'teaserScriptSha256':teaser_sha(e)}
            elif args.command=='validate':
                m,a,dur,p,align,ident=validate(e,d);item={'slug':slug,'status':'INPUTS_VALID','inputId':ident,'duration':dur,'providerAlignment':bool(align)}
            else:
                status,result=render(e,d,outs);item={'slug':slug,'status':status,'duration':result['durationSeconds'],'teaser':result['teaser']}
        except (Invalid,FileNotFoundError,KeyError,ValueError,TypeError,subprocess.SubprocessError,RuntimeError,OSError) as exc:
            item={'slug':slug,'status':'BLOCKED','reason':str(exc)[:300]}
        summary.append(item);print(json.dumps(item,ensure_ascii=False),flush=True)
    counts=dict(Counter(x['status'] for x in summary));print(json.dumps({'counts':counts},ensure_ascii=False),flush=True)
    if any(x['status']=='BLOCKED' for x in summary):return 2
    return 0

if __name__=='__main__':
    try:sys.exit(cli())
    except (Invalid,KeyError,ValueError,TypeError,FileNotFoundError,zipfile.BadZipFile) as ex:
        print(f'BLOCKED: {ex}',file=sys.stderr);sys.exit(2)
