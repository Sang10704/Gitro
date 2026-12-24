// Beat-locked 126 BPM GITRO trailer renderer (1920x1080, 60fps, H.264 yuv420p).
// Synced to exact drum transients of Neon Brawl.mp3:
//   0.00-2.00s: Silent Cold Open (clean circular icon fades in -> into shadow)
//   2.00s:      Music starts at 0.45s (HUGE 0.48s opening drum hit -> 01_intro!)
//   5.65s:      02_lobby (Mộc Cảng Social Lobby)
//   9.60s:      03_tables (Classic / Neon / Casual on real beats)
//   14.45s:     04_epic_cues (5 custom-animated epic cues, razor-sharp 0.12s slidedown wipes every 1.18s)
//   20.35s:     05_ranked (MASSIVE 18.82s chorus drop -> 2-hand IK break shot!)
//   25.45-30.0s: 06_outro (slow majestic pull-back + zooming circular icon grand finale!)
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

function findFfmpeg() {
  if (process.env.FFMPEG && existsSync(process.env.FFMPEG)) return process.env.FFMPEG;
  const pathCheck = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  if (pathCheck.status === 0) return 'ffmpeg';
  const py = spawnSync('python', ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], {
    encoding: 'utf8',
  });
  const candidate = (py.stdout || '').trim();
  if (py.status === 0 && candidate && existsSync(candidate)) return candidate;
  throw new Error('FFmpeg not found in PATH or Python imageio_ffmpeg. Set FFMPEG=<path>.');
}

function findBgm() {
  const candidates = [
    process.env.BGM,
    resolve('trailer/bgm.mp3'),
    resolve(homedir(), 'Downloads/Neon Brawl.mp3'),
    resolve(homedir(), 'Downloads/Neon Brawl (1).mp3'),
    resolve('public/assets/sounds/late-cafe-swing.mp3'),
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error('No BGM file found.');
}

function escapeDrawtext(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

const ffmpeg = findFfmpeg();
const bgmPath = findBgm();
const dir = resolve('trailer');
const iconPath = existsSync(resolve(dir, 'icon_clean.png'))
  ? resolve(dir, 'icon_clean.png')
  : resolve('public/icon-512.png');

const fontBold = existsSync('C:/Windows/Fonts/segoeuib.ttf')
  ? 'C:/Windows/Fonts/segoeuib.ttf'
  : existsSync('C:/Windows/Fonts/arialbd.ttf')
  ? 'C:/Windows/Fonts/arialbd.ttf'
  : 'C:/Windows/Fonts/arial.ttf';
const fontReg = existsSync('C:/Windows/Fonts/segoeui.ttf')
  ? 'C:/Windows/Fonts/segoeui.ttf'
  : 'C:/Windows/Fonts/arial.ttf';

const fBold = escapeDrawtext(resolve(fontBold).replaceAll('\\', '/'));
const fReg = escapeDrawtext(resolve(fontReg).replaceAll('\\', '/'));

const requiredClips = [
  '01_intro.mp4',
  '02_lobby.mp4',
  '03_tables.mp4',
  '04_cue_0.mp4',
  '04_cue_1.mp4',
  '04_cue_2.mp4',
  '04_cue_3.mp4',
  '04_cue_4.mp4',
  '05_ranked.mp4',
  '06_outro.mp4',
];
const missing = requiredClips.filter((c) => !existsSync(resolve(dir, c)));
if (missing.length) {
  console.error(`Missing raw clips in ${dir}: ${missing.join(', ')}`);
  process.exit(1);
}

console.log(`[render] FFmpeg: ${ffmpeg}`);
console.log(`[render] Icon:   ${iconPath}`);
console.log(`[render] BGM:    ${bgmPath}`);

// Step 1: Build the 5-cue vertical slidedown montage (04_epic_cues.mp4, total = 6.14s)
// ONLY the 5 epic cues with custom animations, razor-sharp 0.12s slidedown wipes every 1.18s!
const cueLabels = [
  'HAI TRIEU  ·  FISHING ROD CUE',
  'YEN TRUC  ·  BAMBOO PIPE CUE',
  'ANH DAO  ·  KATANA CUE',
  'NGAN THUONG  ·  STEEL BLADE CUE',
  'TRINH SAT  ·  RECON SCOPE CUE',
];
const cueStep = 1.18;
const wipeDur = 0.12;
const cueArgs = ['-y', '-loglevel', 'warning'];
for (let i = 0; i < 5; i++) {
  cueArgs.push('-i', resolve(dir, `04_cue_${i}.mp4`));
}
const cueFilters = [];
for (let i = 0; i < 5; i++) {
  const trimDur = i === 4 ? 1.36 : cueStep + wipeDur + 0.02;
  cueFilters.push(
    `[${i}:v]trim=duration=${trimDur.toFixed(3)},setpts=PTS-STARTPTS,fps=60,settb=1/60,scale=1920:1080,setsar=1,eq=contrast=1.05:saturation=1.10,format=yuv420p,` +
      `drawtext=fontfile='${fBold}':text='EPIC ANIMATED CUES':fontcolor=white:fontsize=52:shadowcolor=black@0.85:shadowx=0:shadowy=4:x=(w-text_w)/2:y=h*0.81,` +
      `drawtext=fontfile='${fReg}':text='${escapeDrawtext(cueLabels[i])}':fontcolor=#f4d395:fontsize=25:shadowcolor=black@0.85:shadowx=0:shadowy=3:x=(w-text_w)/2:y=h*0.885[c${i}]`
  );
}
let prevTag = 'c0';
let offset = cueStep;
for (let i = 1; i < 5; i++) {
  const outTag = i === 4 ? 'cues_v' : `cx${i}`;
  cueFilters.push(
    `[${prevTag}][c${i}]xfade=transition=slidedown:duration=${wipeDur.toFixed(3)}:offset=${offset.toFixed(3)}[${outTag}]`
  );
  prevTag = outTag;
  offset += cueStep;
}
const epicCuesOut = resolve(dir, '04_epic_cues.mp4');
cueArgs.push(
  '-filter_complex',
  cueFilters.join(';'),
  '-map',
  '[cues_v]',
  '-an',
  '-threads',
  '2',
  '-c:v',
  'libx264',
  '-preset',
  'veryfast',
  '-crf',
  '16',
  '-x264-params',
  'rc-lookahead=12',
  '-pix_fmt',
  'yuv420p',
  '-r',
  '60',
  '-t',
  '6.14',
  epicCuesOut
);
const r1 = spawnSync(ffmpeg, cueArgs, { stdio: 'inherit' });
if (r1.status !== 0) process.exit(r1.status ?? 1);

// Step 2: Build the zoomed-in circular icon finale overlay clip (06_outro_final.mp4, 4.65s)
// Slow pull-back hall + clean circular icon smoothly zooming UP big (150px -> 440px) in final 1.6s as closing lockup!
const outroFinal = resolve(dir, '06_outro_final.mp4');
const outroArgs = [
  '-y',
  '-loglevel',
  'warning',
  '-i',
  resolve(dir, '06_outro.mp4'), // 0
  '-loop',
  '1',
  '-t',
  '4.65',
  '-i',
  iconPath, // 1: clean circular RGBA icon (ZERO dark box!)
  '-filter_complex',
  [
    // Base slow hall pull-back gently darkening during finale zoom (t = 2.6 -> 4.2)
    `[0:v]trim=duration=4.65,setpts=PTS-STARTPTS,fps=60,settb=1/60,scale=1920:1080,setsar=1,eq=contrast=1.05:saturation=1.08,format=rgba[o_base]`,
    `color=c=#05070a:s=1920x1080:r=60:d=4.65,format=rgba,fade=t=in:st=2.55:d=1.35:alpha=1[o_dim]`,
    `[o_base][o_dim]overlay=0:0:shortest=1[o_bg]`,
    // Clean circular icon: enters at t=1.2s, smoothly zooms BIG from 170px -> 450px over t=2.55->4.25s as grand finale!
    `[1:v]fps=60,format=rgba,scale=w='min(460,max(168,168+292*pow(max(0,min(1,(t-2.55)/1.55)),2)))':h=-1:eval=frame,fade=t=in:st=1.05:d=0.45:alpha=1,fade=t=out:st=4.20:d=0.45:alpha=1[o_ico]`,
    `[o_bg][o_ico]overlay=(W-w)/2:(H-h)/2-H*0.06:eval=frame:shortest=1,format=yuv420p,settb=1/60,` +
      `drawtext=fontfile='${fBold}':text='GITRO':fontcolor=white:fontsize=90:shadowcolor=black@0.9:shadowx=0:shadowy=4:x=(w-text_w)/2:y=h*0.72:alpha='if(lt(t,1.35),max(0,(t-0.95)/0.4),if(gt(t,4.15),max(0,(4.60-t)/0.45),1))',` +
      `drawtext=fontfile='${fReg}':text='PLAY NOW':fontcolor=#f4d395:fontsize=34:shadowcolor=black@0.9:shadowx=0:shadowy=3:x=(w-text_w)/2:y=h*0.83:alpha='if(lt(t,1.55),max(0,(t-1.15)/0.4),if(gt(t,4.15),max(0,(4.60-t)/0.45),1))',` +
      `fade=t=out:st=4.15:d=0.50[o_out]`,
  ].join(';'),
  '-map',
  '[o_out]',
  '-an',
  '-threads',
  '2',
  '-c:v',
  'libx264',
  '-preset',
  'veryfast',
  '-crf',
  '16',
  '-x264-params',
  'rc-lookahead=12',
  '-pix_fmt',
  'yuv420p',
  '-r',
  '60',
  '-t',
  '4.65',
  outroFinal,
];
const rOutro = spawnSync(ffmpeg, outroArgs, { stdio: 'inherit' });
if (rOutro.status !== 0) process.exit(rOutro.status ?? 1);

// Step 3: Final Beat-Locked Assembly (30.00s)
const bgmStart = Number(process.env.BGM_START || '0.45');
const mainArgs = [
  '-y',
  '-loglevel',
  'warning',
  '-loop',
  '1',
  '-t',
  '2.00',
  '-i',
  iconPath, // 0: clean circular icon for silent Cold Open
  '-i',
  resolve(dir, '01_intro.mp4'), // 1
  '-i',
  resolve(dir, '02_lobby.mp4'), // 2
  '-i',
  resolve(dir, '03_tables.mp4'), // 3
  '-i',
  epicCuesOut, // 4
  '-i',
  resolve(dir, '05_ranked.mp4'), // 5
  '-i',
  outroFinal, // 6
  '-ss',
  String(bgmStart),
  '-i',
  bgmPath, // 7: Neon Brawl.mp3 starting at 0.45s so 0.48s huge hit lands right at t=2.03s!
];

const xfade = 0.28;
const f = [
  // Cold Open (0.00 -> 2.00s, pure silence): clean circular icon appears and fades into shadow
  `color=c=#05070a:s=1920x1080:r=60:d=2.00,format=rgba[bg0]`,
  `[0:v]fps=60,scale=260:260,format=rgba,fade=t=in:st=0.20:d=0.55:alpha=1,fade=t=out:st=1.25:d=0.70:alpha=1[ico0]`,
  `[bg0][ico0]overlay=(W-w)/2:(H-h)/2:shortest=1,format=yuv420p,settb=1/60[s0]`,

  // 01_intro (3.93s): hard cut right on 2.00s beat explosion!
  `[1:v]trim=duration=3.93,setpts=PTS-STARTPTS,fps=60,settb=1/60,scale=1920:1080,setsar=1,eq=contrast=1.05:saturation=1.10,format=yuv420p,` +
    `drawtext=fontfile='${fBold}':text='GITRO':fontcolor=white:fontsize=84:shadowcolor=black@0.85:shadowx=0:shadowy=4:x=(w-text_w)/2:y=h*0.74:alpha='if(lt(t,0.20),t/0.20,if(gt(t,3.30),max(0,(3.65-t)/0.35),1))',` +
    `drawtext=fontfile='${fReg}':text='MORE THAN JUST BILLIARDS':fontcolor=#f4d395:fontsize=30:shadowcolor=black@0.85:shadowx=0:shadowy=3:x=(w-text_w)/2:y=h*0.845:alpha='if(lt(t,0.40),max(0,(t-0.12)/0.28),if(gt(t,3.30),max(0,(3.65-t)/0.35),1))'[s1]`,

  // 02_lobby (4.23s)
  `[2:v]trim=duration=4.23,setpts=PTS-STARTPTS,fps=60,settb=1/60,scale=1920:1080,setsar=1,eq=contrast=1.05:saturation=1.10,format=yuv420p,` +
    `drawtext=fontfile='${fBold}':text='NEW SOCIAL LOBBY':fontcolor=white:fontsize=62:shadowcolor=black@0.85:shadowx=0:shadowy=4:x=(w-text_w)/2:y=h*0.81:alpha='if(lt(t,0.30),t/0.30,if(gt(t,3.60),max(0,(3.95-t)/0.35),1))'[s2]`,

  // 03_tables (5.13s)
  `[3:v]trim=duration=5.13,setpts=PTS-STARTPTS,fps=60,settb=1/60,scale=1920:1080,setsar=1,eq=contrast=1.06:saturation=1.12,format=yuv420p,` +
    `drawtext=fontfile='${fBold}':text='CLASSIC  ·  NEON  ·  CASUAL':fontcolor=white:fontsize=58:shadowcolor=black@0.85:shadowx=0:shadowy=4:x=(w-text_w)/2:y=h*0.81:alpha='if(lt(t,0.30),t/0.30,if(gt(t,4.50),max(0,(4.85-t)/0.35),1))'[s3]`,

  // 04_epic_cues (6.14s)
  `[4:v]trim=duration=6.14,setpts=PTS-STARTPTS,fps=60,settb=1/60,scale=1920:1080,setsar=1,format=yuv420p[s4]`,

  // 05_ranked (5.38s)
  `[5:v]trim=duration=5.38,setpts=PTS-STARTPTS,fps=60,settb=1/60,scale=1920:1080,setsar=1,eq=contrast=1.06:saturation=1.12,format=yuv420p,` +
    `drawtext=fontfile='${fBold}':text='RANKED MODE':fontcolor=white:fontsize=68:shadowcolor=black@0.85:shadowx=0:shadowy=4:x=(w-text_w)/2:y=h*0.81:alpha='if(lt(t,0.30),t/0.30,if(gt(t,4.75),max(0,(5.10-t)/0.35),1))'[s5]`,

  // 06_outro_final (4.65s)
  `[6:v]trim=duration=4.65,setpts=PTS-STARTPTS,fps=60,settb=1/60,scale=1920:1080,setsar=1,format=yuv420p[s6]`,

  // Exact beat-locked timeline:
  // s0 (2.00) + s1 (3.93) = 5.93 -> offset 5.65
  `[s0][s1]concat=n=2:v=1:a=0,fps=60,settb=1/60[m1]`,
  // 5.65 + 4.23 = 9.88 -> offset 9.60 (lands on t_music=8.05s drum hit!)
  `[m1][s2]xfade=transition=fade:duration=${xfade}:offset=5.65[m2]`,
  // 9.60 + 5.13 = 14.73 -> offset 14.45 (lands on t_music=12.90s build-up hit!)
  `[m2][s3]xfade=transition=fade:duration=${xfade}:offset=9.60[m3]`,
  // 14.45 + 6.14 = 20.59 -> offset 20.35 (lands on t_music=18.82s MASSIVE CHORUS DROP!)
  `[m3][s4]xfade=transition=slidedown:duration=0.18:offset=14.45[m4]`,
  // 20.35 + 5.38 = 25.73 -> offset 25.45
  `[m4][s5]xfade=transition=fadeblack:duration=0.22:offset=20.35[m5]`,
  // 25.45 + 4.65 = 30.10
  `[m5][s6]xfade=transition=fade:duration=${xfade}:offset=25.45[v_out]`,

  // Audio: 2.00s pure silence, then Neon Brawl.mp3 (from 0.45s) hits hard at 2.00s -> fades out cleanly at 28.4->30.0s
  `[7:a]atrim=duration=28.05,asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.03,afade=t=out:st=26.4:d=1.65,adelay=2000|2000,apad=whole_dur=30.05[a_out]`,
];

const finalOut = resolve('gitro_trailer.mp4');
mainArgs.push(
  '-filter_complex',
  f.join(';'),
  '-map',
  '[v_out]',
  '-map',
  '[a_out]',
  '-threads',
  '2',
  '-c:v',
  'libx264',
  '-preset',
  'veryfast',
  '-crf',
  '18',
  '-x264-params',
  'rc-lookahead=16',
  '-pix_fmt',
  'yuv420p',
  '-r',
  '60',
  '-c:a',
  'aac',
  '-b:a',
  '192k',
  '-movflags',
  '+faststart',
  '-t',
  '30.05',
  finalOut
);

const r2 = spawnSync(ffmpeg, mainArgs, { stdio: 'inherit' });
if (r2.status !== 0) process.exit(r2.status ?? 1);
console.log(`[render] Done! Output: ${finalOut}`);
