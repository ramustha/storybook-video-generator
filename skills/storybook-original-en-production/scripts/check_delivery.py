#!/usr/bin/env python3
"""Read-only technical gate for an original EN storybook MP4; no network or generation.
Human listening, visual quality and rights review are separate required gates.
"""
import argparse, json, math, re, subprocess, sys, unicodedata
from fractions import Fraction
from pathlib import Path

def run(args):
    return subprocess.run(args, check=True, capture_output=True, text=True)

def canon(text):
    return ' '.join(unicodedata.normalize('NFC', text).replace('’', "'").replace('“','"').replace('”','"').split())

def seconds(s):
    h,m,rest=s.split(':'); sec,ms=rest.split(',')
    if not (0<=int(m)<60 and 0<=int(sec)<60 and len(ms)==3):
        raise ValueError("Invalid SRT timestamp")
    return int(h)*3600+int(m)*60+int(sec)+int(ms)/1000

def parse_srt(txt):
    cues=[]
    for block in re.split(r'\n\s*\n',txt.replace('\r\n','\n').strip()):
        lines=block.splitlines()
        if len(lines)<3 or not lines[0].isdigit() or int(lines[0])!=len(cues)+1:raise ValueError("Invalid SRT numbering")
        t=re.fullmatch(r'(\d{2}:\d{2}:\d{2},\d{3}) --> (\d{2}:\d{2}:\d{2},\d{3})',lines[1])
        if not t:raise ValueError("Invalid SRT timestamp line")
        a,b=map(seconds,t.groups())
        if a<0 or b<=a or (cues and a<cues[-1][1]-.002):raise ValueError("Overlapping/out-of-order cue")
        if not ' '.join(lines[2:]).strip():raise ValueError("Empty cue")
        cues.append((a,b,' '.join(lines[2:])))
    if not cues:raise ValueError("Empty SRT")
    return cues

def check(video, srt, transcript):
    p=json.loads(run(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(video)]).stdout)
    streams=p['streams'];v=[s for s in streams if s['codec_type']=='video'];a=[s for s in streams if s['codec_type']=='audio']
    failures=[]
    if len(v)!=1 or len(a)!=1 or len(streams)!=2:raise ValueError("Expected one video and one audio stream")
    v,a=v[0],a[0]
    if not (v['codec_name']=='h264' and v['width']==1920 and v['height']==1080 and Fraction(v['r_frame_rate'])==24):failures.append('Video must be H.264 1920x1080 24 fps')
    if not (a['codec_name']=='aac' and a['sample_rate']=='48000' and a['channels']==1):failures.append('Audio must be AAC mono 48000 Hz')
    duration=float(p['format']['duration'])
    if not math.isfinite(duration) or duration<=0:raise ValueError("Invalid duration")
    if abs(float(v['duration'])-float(a['duration']))>.125:failures.append("Audio/video durations differ by >125 ms")
    cues=parse_srt(srt.read_text(encoding='utf-8-sig'))
    spoken=canon(transcript.read_text(encoding='utf-8-sig'))
    if canon(' '.join(t for _,_,t in cues))!=spoken:failures.append("SRT text differs from approved transcript")
    if cues[-1][1]>duration+.083:failures.append("Caption end outside clip")
    if any(len(t)>100 for _,_,t in cues):failures.append("Caption too long: review line wrapping")
    run(['ffmpeg','-v','error','-nostdin','-xerror','-i',str(video),'-f','null','-'])
    result=run(['ffmpeg','-hide_banner','-nostdin','-i',str(video),'-vn','-af','loudnorm=I=-17:LRA=7:TP=-2:print_format=json','-f','null','-'])
    m=re.findall(r'\{[^{}]*"input_i"[^{}]*\}',result.stderr,re.S)
    if not m:raise ValueError("Loudness measurement missing")
    measured=json.loads(m[-1]);lufs=float(measured['input_i']);peak=float(measured['input_tp'])
    if not (math.isfinite(lufs) and -19<=lufs<=-15):failures.append("Integrated loudness outside -17 +/- 2 LUFS")
    if not (math.isfinite(peak) and peak<=-1):failures.append("True peak higher than -1 dBTP (encoding tolerance)")
    return {'status':'TECHNICALLY_CHECKED' if not failures else 'BLOCKED','durationSeconds':duration,'cueCount':len(cues),'spokenWords':len(spoken.split()),'wordsPerMinute':round(len(spoken.split())/duration*60,1),'integratedLUFS':lufs,'truePeakDBTP':peak,'fullDecode':'passed','failures':failures,'remainingReview':['Actual playback/listening and pronunciation','All 8 scene/continuity/caption frames','Originality, commercial rights and separate release approval']}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--video',required=True,type=Path);p.add_argument('--srt',required=True,type=Path);p.add_argument('--transcript',required=True,type=Path)
    args=p.parse_args()
    try:
        report=check(args.video,args.srt,args.transcript);print(json.dumps(report,indent=2));return 2 if report['failures'] else 0
    except (OSError,ValueError,KeyError,subprocess.CalledProcessError,ZeroDivisionError) as exc:
        print(json.dumps({'status':'BLOCKED','reason':str(exc)[:300]}));return 2

if __name__=='__main__':sys.exit(main())
