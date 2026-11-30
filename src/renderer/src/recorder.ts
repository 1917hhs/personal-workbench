// 录音：直接录成 16kHz 单声道 WAV。
// 不用 MediaRecorder 的 webm：那种文件不带总时长，播放器进度条不准、拖不动；WAV 时长准确，也正好是语音识别要的格式。
// 录音中途可以换麦克风；随时能读到当前音量（界面上的音量条、没声音提醒）。

const RATE = 16000
const MIC_KEY = 'memo.mic'

export const savedMic = () => {
  try {
    return localStorage.getItem(MIC_KEY) || ''
  } catch {
    return ''
  }
}
const saveMic = (id: string) => {
  try {
    localStorage.setItem(MIC_KEY, id)
  } catch {}
}

/** 本机的麦克风列表（要先拿到过一次麦克风权限，才有名字） */
export async function listMics() {
  const all = await navigator.mediaDevices.enumerateDevices()
  return all.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications').map((d, i) => ({ id: d.deviceId, name: d.label || `麦克风 ${i + 1}` }))
}

export class WavRecorder {
  private ctx: AudioContext
  private proc: ScriptProcessorNode
  private src: MediaStreamAudioSourceNode | null = null
  private stream: MediaStream | null = null
  private chunks: Int16Array[] = []
  private samples = 0
  /** 当前音量（0~1，最近一小段的峰值） */
  level = 0
  /** 整段录音到目前为止的最大音量 */
  peak = 0
  micId = ''

  private constructor() {
    this.ctx = new AudioContext({ sampleRate: RATE })
    this.proc = this.ctx.createScriptProcessor(4096, 1, 1)
    this.proc.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0)
      const out = new Int16Array(d.length)
      let p = 0
      for (let i = 0; i < d.length; i++) {
        const v = Math.max(-1, Math.min(1, d[i]))
        const a = v < 0 ? -v : v
        if (a > p) p = a
        out[i] = v < 0 ? v * 0x8000 : v * 0x7fff
      }
      this.level = p
      if (p > this.peak) this.peak = p
      this.chunks.push(out)
      this.samples += out.length
    }
    this.proc.connect(this.ctx.destination) // 不连到输出不会触发处理；输出是静音
  }

  static async start(micId = savedMic()) {
    const r = new WavRecorder()
    try {
      await r.useMic(micId)
      // 没选过麦克风、系统默认的又是虚拟麦克风（Steam、声卡软件等，永远没声音）时，自动换成真的麦克风
      if (!micId) {
        const label = r.stream?.getAudioTracks()[0]?.label || ''
        if (VIRTUAL.test(label)) {
          const real = (await listMics()).find((m) => m.id !== 'default' && !VIRTUAL.test(m.name))
          if (real) await r.useMic(real.id)
        }
      }
    } catch (e) {
      r.close()
      throw e
    }
    return r
  }

  /** 换麦克风（录音中途也可以换，录好的部分保留） */
  async useMic(micId: string) {
    const get = (id: string) => navigator.mediaDevices.getUserMedia({ audio: { ...(id ? { deviceId: { exact: id } } : {}), echoCancellation: false, noiseSuppression: true, autoGainControl: true } })
    let stream: MediaStream
    try {
      stream = await get(micId)
    } catch (e) {
      if (!micId) throw e
      stream = await get('') // 上次选的麦克风拔掉了：用系统默认的
    }
    this.src?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = stream
    this.src = this.ctx.createMediaStreamSource(stream)
    this.src.connect(this.proc)
    this.micId = stream.getAudioTracks()[0]?.getSettings().deviceId || micId
    this.peak = 0 // 换了麦克风重新判断有没有声音
    if (micId) saveMic(micId)
  }

  get seconds() {
    return this.samples / RATE
  }

  private closed = false
  private close() {
    if (this.closed) return
    this.closed = true
    this.proc.onaudioprocess = null
    this.src?.disconnect()
    this.proc.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    this.ctx.close().catch(() => {})
  }

  cancel() {
    this.close()
    this.chunks = []
  }

  /** 停止并返回 WAV 文件内容 */
  stop(): { wav: ArrayBuffer; seconds: number; peak: number } {
    this.close()
    const n = this.samples
    const buf = new ArrayBuffer(44 + n * 2)
    const v = new DataView(buf)
    const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
    str(0, 'RIFF')
    v.setUint32(4, 36 + n * 2, true)
    str(8, 'WAVE')
    str(12, 'fmt ')
    v.setUint32(16, 16, true)
    v.setUint16(20, 1, true) // PCM
    v.setUint16(22, 1, true) // 单声道
    v.setUint32(24, RATE, true)
    v.setUint32(28, RATE * 2, true)
    v.setUint16(32, 2, true)
    v.setUint16(34, 16, true)
    str(36, 'data')
    v.setUint32(40, n * 2, true)
    let o = 44
    for (const c of this.chunks) {
      new Int16Array(buf, o, c.length).set(c)
      o += c.length * 2
    }
    this.chunks = []
    return { wav: buf, seconds: n / RATE, peak: this.peak }
  }
}

const VIRTUAL = /steam|virtual|cable|voicemeeter|vb-audio|obs|nvidia broadcast|立体声混音|stereo mix/i

/** 音量低于这个就当「没收到声音」（大约是满幅的 0.3%） */
export const SILENT = 0.003
