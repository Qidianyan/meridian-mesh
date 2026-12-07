// Muxes a human-recorded voiceover track (M4A/WAV/MP3) with the 1080p silent demo
// while strictly checking Devpost's < 120s official duration requirement.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const DEFAULT_OUT = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'materials',
  'meridian_mesh_demo_narrated_1080p.mp4'
);
const VIDEO_PATH = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'materials',
  'meridian_mesh_demo_silent_1080p.mp4'
);

function printUsage() {
  console.log(
    'Usage: node scripts/mux-human-narration.mjs --audio <human-voice.(m4a|wav|mp3)> [--video <input.mp4>] [--out <output.mp4>]'
  );
  console.log(
    '   or: node scripts/mux-human-narration.mjs <human-voice.(m4a|wav|mp3)> [output.mp4]'
  );
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  printUsage();
  process.exit(0);
}

let audioPath = '';
let videoPath = VIDEO_PATH;
let outPath = '';
const positional = [];

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--audio' || arg === '-a') {
    audioPath = args[i + 1] ?? '';
    i += 1;
  } else if (arg.startsWith('--audio=')) {
    audioPath = arg.slice('--audio='.length);
  } else if (arg === '--video' || arg === '-v') {
    videoPath = args[i + 1] ?? '';
    i += 1;
  } else if (arg.startsWith('--video=')) {
    videoPath = arg.slice('--video='.length);
  } else if (arg === '--out' || arg === '-o') {
    outPath = args[i + 1] ?? '';
    i += 1;
  } else if (arg.startsWith('--out=')) {
    outPath = arg.slice('--out='.length);
  } else if (arg.startsWith('-')) {
    console.error(`Unknown option: ${arg}`);
    printUsage();
    process.exit(2);
  } else {
    positional.push(arg);
  }
}

if (!audioPath && positional[0]) {
  audioPath = positional[0];
}
if (!outPath) {
  outPath = positional[1] || DEFAULT_OUT;
}

if (!audioPath || !existsSync(audioPath)) {
  printUsage();
  process.exit(2);
}
if (!videoPath || !existsSync(videoPath)) {
  console.error(`Missing input video master: ${videoPath}`);
  process.exit(1);
}

execFileSync(
  'ffmpeg',
  [
    '-y',
    '-i',
    videoPath,
    '-i',
    audioPath,
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-shortest',
    '-movflags',
    '+faststart',
    outPath,
  ],
  { stdio: 'inherit' }
);

const probe = JSON.parse(
  execFileSync('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_format', outPath], {
    encoding: 'utf8',
  })
);
const duration = Number(probe.format.duration);
if (duration >= 120) {
  throw new Error(`Narrated video is ${duration.toFixed(1)}s, exceeding Devpost's < 2 minute limit!`);
}
console.log(`Muxed human-narrated 1080p MP4 (${duration.toFixed(1)}s < 120s): ${outPath}`);
