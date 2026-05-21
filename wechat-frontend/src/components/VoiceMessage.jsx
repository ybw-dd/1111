import { Button, Space } from 'antd-mobile'

// ============================================
// 步骤6：语音消息组件 - 展示和播放语音消息
// ============================================
export default function VoiceMessage({
  msg, isSelf, currentlyPlaying, playProgress,
  playAudioWithFallback, seekAudio, togglePlaybackSpeed,
  playbackSpeed, convertVoiceToText, isConverting,
  voiceToText, formatAudioTime
}) {
  return (
    <>
      {/* 语音消息主体 - 播放按钮 + 波形 + 时长 */}
      <div className={`voice-msg ${currentlyPlaying === msg.id ? 'playing' : ''}`}>
        {/* 播放/暂停按钮 */}
        <div className="voice-play-icon" onClick={() => playAudioWithFallback(msg.id, msg.content, msg.audio_format)}>
          {currentlyPlaying === msg.id ? '⏸' : '▶'}
        </div>
        
        {/* 波形容器 - 点击可拖动进度 */}
        <div className="voice-wave-container" onClick={(e) => seekAudio(e, msg.id)}>
          {/* 进度条 */}
          <div className="voice-progress-bar">
            <div className="voice-progress-fill" style={{ width: `${currentlyPlaying === msg.id ? playProgress : 0}%` }}></div>
          </div>
          
          {/* 波形动画条 - 视觉效果 */}
          <div className="voice-wave-bars">
            {Array.from({ length: 15 }).map((_, i) => (
              <span key={i} className="wave-bar" style={{
                height: `${10 + Math.sin(i * 0.8) * 10 + Math.random() * 10}px`,
                animationDelay: `${i * 0.08}s`
              }}></span>
            ))}
          </div>
        </div>
        
        {/* 语音时长 */}
        <span className="voice-duration">{formatAudioTime(msg.duration || 0)}</span>
      </div>
      
      {/* 语音操作按钮 - 变速 + 转文字 */}
      <div className="voice-actions">
        {/* 变速按钮 */}
        <button className="voice-action-btn" onClick={(e) => {
          e.stopPropagation()
          togglePlaybackSpeed()
        }}>
          {playbackSpeed}x
        </button>
        
        {/* 【讲解】转文字按钮 - 点击触发convertVoiceToText */}
        <button className="voice-action-btn" onClick={(e) => {
          e.stopPropagation()
          convertVoiceToText(msg.id, msg.content, msg.audio_format, msg.transcript)
        }} disabled={isConverting}>
          📝 {isConverting ? '转换中...' : (msg.transcript ? '查看文字' : '转文字')}
        </button>
      </div>
      
      {/* 语音转文字展示 - 如果已有transcript或转换后有结果 */}
      {(voiceToText[msg.id] || msg.transcript) && (
        <div className="voice-text-preview">
          <span className="voice-text-label">语音转文字：</span>
          <span className="voice-text-content">{voiceToText[msg.id] || msg.transcript}</span>
        </div>
      )}
    </>
  )
}
