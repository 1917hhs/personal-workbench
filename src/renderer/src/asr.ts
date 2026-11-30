import { api } from './lib'

/** 把一段音频（任意格式，浏览器能播的就行）解码成 16kHz 单声道，交给本机识别模型转成文字 */
export async function transcribeUrl(src: string, onPart?: (done: number, total: number) => void): Promise<string> {
  const buf = await (await fetch(src)).arrayBuffer()
  const ctx = new AudioContext()
  let audio: AudioBuffer
  try {
    audio = await ctx.decodeAudioData(buf)
  } catch {
    throw new Error('这段音频的格式读不出来')
  } finally {
    ctx.close().catch(() => {})
  }
  const rate = 16000
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(audio.duration * rate)), rate)
  const s = off.createBufferSource()
  s.buffer = audio
  s.connect(off.destination)
  s.start()
  const out = await off.startRendering()
  // 音量检查：几乎没声音的直接说明原因；声音太小的放大到正常音量再识别
  const d = out.getChannelData(0)
  let peak = 0
  for (let i = 0; i < d.length; i++) {
    const a = d[i] < 0 ? -d[i] : d[i]
    if (a > peak) peak = a
  }
  if (peak < 0.003) throw new Error('这段录音几乎没有声音（录音时麦克风可能选错了或被静音），识别不出文字。录音时可在红色录音条里换麦克风，看音量条有没有跳动')
  if (peak < 0.3) {
    const g = 0.5 / peak
    for (let i = 0; i < d.length; i++) d[i] *= g
  }
  const off2 = onPart ? api.on('asr:part', onPart) : null
  try {
    return await api.call('asr:transcribe', out.getChannelData(0))
  } finally {
    off2?.()
  }
}
