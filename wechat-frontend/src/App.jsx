import { useState, useEffect, useRef, useCallback } from 'react'
import { Button, Input, List, Toast, Popup, Modal, Badge, Space } from 'antd-mobile'
import { Virtuoso } from 'react-virtuoso'
import axios from 'axios'
import './App.css'

const API = import.meta.env?.VITE_API_URL || 'http://localhost:8002'
const WS_URL = typeof window !== 'undefined' && import.meta.env?.VITE_WS_URL || 'ws://localhost:8002/ws'

const EMOTICONS = ['😊', '😂', '🤣', '😍', '🥰', '😎', '🤔', '😢', '😭', '😡', '👍', '👎', '❤️', '🔥', '🎉', '✨']

// 随机生成头像（使用 Canvas 绘制）
const generateAvatar = (username, size = 64) => {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  
  // 从用户名生成哈希值作为种子
  let hash = 0
  for (let i = 0; i < username.length; i++) {
    hash = username.charCodeAt(i) + ((hash << 5) - hash)
  }
  
  // 从哈希值生成颜色
  const colors = []
  for (let i = 0; i < 3; i++) {
    const value = (hash >> (i * 8)) & 0xFF
    colors.push(value)
  }
  
  // 背景色
  const bgColor = `rgb(${colors[0] % 128 + 100}, ${colors[1] % 128 + 100}, ${colors[2] % 128 + 100})`
  ctx.fillStyle = bgColor
  ctx.fillRect(0, 0, size, size)
  
  // 绘制圆形背景
  const centerX = size / 2
  const centerY = size / 2
  const radius = size * 0.4
  
  // 绘制脸
  ctx.beginPath()
  ctx.arc(centerX, centerY, radius, 0, Math.PI * 2)
  ctx.fillStyle = '#FFE0BD'
  ctx.fill()
  
  // 绘制眼睛
  const eyeOffsetX = radius * 0.35
  const eyeOffsetY = radius * 0.15
  const eyeRadius = radius * 0.15
  
  ctx.beginPath()
  ctx.arc(centerX - eyeOffsetX, centerY - eyeOffsetY, eyeRadius, 0, Math.PI * 2)
  ctx.fillStyle = '#333'
  ctx.fill()
  
  ctx.beginPath()
  ctx.arc(centerX + eyeOffsetX, centerY - eyeOffsetY, eyeRadius, 0, Math.PI * 2)
  ctx.fillStyle = '#333'
  ctx.fill()
  
  // 绘制嘴巴（微笑）
  ctx.beginPath()
  ctx.arc(centerX, centerY + radius * 0.2, radius * 0.3, 0.1 * Math.PI, 0.9 * Math.PI)
  ctx.strokeStyle = '#333'
  ctx.lineWidth = 3
  ctx.stroke()
  
  // 绘制用户名首字母
  ctx.fillStyle = '#FFF'
  ctx.font = `bold ${size * 0.4}px Arial`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const initial = username.charAt(0).toUpperCase()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.3)'
  ctx.shadowBlur = 4
  ctx.shadowOffsetX = 2
  ctx.shadowOffsetY = 2
  ctx.fillText(initial, centerX, centerY)
  
  return canvas.toDataURL('image/png')
}

// 时间格式化工具函数
const formatSendTime = (date) => {
  if (!date) return ''
  let d
  if (typeof date === 'string') {
    d = new Date(date.replace(/-/g, '/'))
  } else if (typeof date === 'number') {
    d = new Date(date)
  } else {
    d = date
  }
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const hours = String(d.getHours()).padStart(2, '0')
  const minutes = String(d.getMinutes()).padStart(2, '0')
  const seconds = String(d.getSeconds()).padStart(2, '0')
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`
}

const formatDisplayTime = (date) => {
  if (!date) return ''
  let d
  if (typeof date === 'string') {
    d = new Date(date.replace(/-/g, '/'))
  } else if (typeof date === 'number') {
    d = new Date(date)
  } else {
    d = date
  }
  const hours = String(d.getHours()).padStart(2, '0')
  const minutes = String(d.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
}

// 请求拦截器：自动附加 Authorization header
axios.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token')
    if (token) {
      config.headers.Authorization = `Bearer ${token}`
    }
    return config
  },
  (error) => {
    return Promise.reject(error)
  }
)

// 响应拦截器：401 时自动刷新 token
let isRefreshing = false
let failedQueue = []

const processQueue = (error, token = null) => {
  failedQueue.forEach(prom => {
    if (error) {
      prom.reject(error)
    } else {
      prom.resolve(token)
    }
  })
  failedQueue = []
}

axios.interceptors.response.use(
  (response) => {
    return response
  },
  async (error) => {
    const originalRequest = error.config
    const requestUrl = originalRequest?.url || ''
    const isRefreshRequest = requestUrl.includes('/refresh')
    const isLoginRequest = requestUrl.includes('/login')

    if (error.response?.status === 401 && !isLoginRequest && !isRefreshRequest && !originalRequest._retry) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject })
        }).then(token => {
          originalRequest.headers.Authorization = `Bearer ${token}`
          return axios(originalRequest)
        }).catch(err => Promise.reject(err))
      }

      originalRequest._retry = true
      isRefreshing = true

      const refreshToken = localStorage.getItem('refreshToken')
      if (!refreshToken) {
        isRefreshing = false
        localStorage.removeItem('token')
        localStorage.removeItem('refreshToken')
        localStorage.removeItem('user')
        window.location.reload()
        return Promise.reject(error)
      }

      try {
        const res = await axios.post(`${API}/refresh`,
          new URLSearchParams({ refresh_token: refreshToken }),
          { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
        )
        const newToken = res.data.access_token
        localStorage.setItem('token', newToken)
        originalRequest.headers.Authorization = `Bearer ${newToken}`
        processQueue(null, newToken)
        return axios(originalRequest)
      } catch (refreshError) {
        processQueue(refreshError, null)
        localStorage.removeItem('token')
        localStorage.removeItem('refreshToken')
        localStorage.removeItem('user')
        window.location.reload()
        return Promise.reject(refreshError)
      } finally {
        isRefreshing = false
      }
    }

    console.error('请求错误:', error)
    if (error.response?.status === 500) {
      Toast.show('服务器内部错误')
    } else if (!error.response) {
      Toast.show('网络连接失败，请检查网络')
    }
    return Promise.reject(error)
  }
)

function App() {
  const [user, setUser] = useState(null)
  const [token, setToken] = useState(localStorage.getItem('token') || null)
  const [refreshToken, setRefreshToken] = useState(localStorage.getItem('refreshToken') || null)
  const [convs, setConvs] = useState([])
  const [currentConv, setCurrentConv] = useState(null)
  const [messages, setMessages] = useState([])
  const [msgContent, setMsgContent] = useState('')
  const [friends, setFriends] = useState([])
  const [friendRequests, setFriendRequests] = useState([])
  const [activeTab, setActiveTab] = useState('conversations')
  const [searchText, setSearchText] = useState('')
  const [showEmoticons, setShowEmoticons] = useState(false)
  const [showProfile, setShowProfile] = useState(false)
  const [showCreateGroup, setShowCreateGroup] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [selectedUsers, setSelectedUsers] = useState([])
  const [allUsers, setAllUsers] = useState([])
  const [showShareCard, setShowShareCard] = useState(false)
  const [shareFriend, setShareFriend] = useState(null)
  const [showForward, setShowForward] = useState(false)
  const [forwardMsg, setForwardMsg] = useState(null)
  const [callingUser, setCallingUser] = useState(null)
  const [callType, setCallType] = useState('voice')
  const [callStatus, setCallStatus] = useState('idle')
  const [localStream, setLocalStream] = useState(null)
  const [remoteStream, setRemoteStream] = useState(null)
  const [isMuted, setIsMuted] = useState(false)
  const [isVideoOff, setIsVideoOff] = useState(false)
  const [callDuration, setCallDuration] = useState(0)
  const peerConnectionRef = useRef(null)
  const callTimerRef = useRef(null)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleteMsgId, setDeleteMsgId] = useState(null)
  const [deleteConvId, setDeleteConvId] = useState(null)
  const [selectedConvs, setSelectedConvs] = useState([])
  const [isSelectMode, setIsSelectMode] = useState(false)
  const [showGroupModal, setShowGroupModal] = useState(false)
  const [friendGroups, setFriendGroups] = useState([
    { id: 1, name: '家人', color: '#ef4444' },
    { id: 2, name: '同事', color: '#3b82f6' },
    { id: 3, name: '朋友', color: '#22c55e' },
    { id: 4, name: '其他', color: '#94a3b8' }
  ])
  const [newGroupName, setNewGroupName] = useState('')
  const [searchMsgText, setSearchMsgText] = useState('')
  const [searchedMessages, setSearchedMessages] = useState([])
  const [showAddFriendModal, setShowAddFriendModal] = useState(false)
  const [addFriendUsername, setAddFriendUsername] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [isLoading, setIsLoading] = useState(false)
  const [networkStatus, setNetworkStatus] = useState('online')

  // 语音消息相关状态
  const [isRecording, setIsRecording] = useState(false)
  const [recordingTimer, setRecordingTimer] = useState(0)
  const [recordingBlob, setRecordingBlob] = useState(null)
  const [showRecordingPanel, setShowRecordingPanel] = useState(false)
  const [currentlyPlaying, setCurrentlyPlaying] = useState(null)
  const [playProgress, setPlayProgress] = useState(0)
  const [playbackSpeed, setPlaybackSpeed] = useState(1)
  const [voiceToText, setVoiceToText] = useState({})
  const [isConverting, setIsConverting] = useState(false)
  const [recordingVolume, setRecordingVolume] = useState(0)
  const [audioWaveform, setAudioWaveform] = useState([])
  const [recordingTranscript, setRecordingTranscript] = useState('')
  const [recordingTranscriptStatus, setRecordingTranscriptStatus] = useState('idle')
  const mediaRecorderRef = useRef(null)
  const audioChunksRef = useRef([])
  const recordingTimerRef = useRef(null)
  const audioRef = useRef(null)
  const audioStreamRef = useRef(null)
  const audioContextRef = useRef(null)
  const noiseSuppressionRef = useRef(null)
  const analyserRef = useRef(null)
  const animationFrameRef = useRef(null)
  const recognitionRef = useRef(null)
  const recordingActiveRef = useRef(false)
  const recordingStartedAtRef = useRef(null)
  const recordingRequestIdRef = useRef(0)
  const recordingTranscriptRef = useRef('')
  const finalTranscriptRef = useRef('')
  const MAX_RECORDING_DURATION = 60

  // ============ 桌面通知相关状态 ============
  const [notificationPermission, setNotificationPermission] = useState('default')
  const [isPageVisible, setIsPageVisible] = useState(true)
  
  // 注册相关状态
  const [loginUsername, setLoginUsername] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [showRegister, setShowRegister] = useState(false)
  const [registerUsername, setRegisterUsername] = useState('')
  const [registerPassword, setRegisterPassword] = useState('')
  const [registerConfirmPassword, setRegisterConfirmPassword] = useState('')
  const [sliderVerified, setSliderVerified] = useState(false)
  const [sliderPosition, setSliderPosition] = useState(0)
  
  const wsRef = useRef(null)
  const msgListRef = useRef(null)
  const userRef = useRef(null)
  const currentConvRef = useRef(null)
  const convsRef = useRef([])
  const reconnectAttemptsRef = useRef(0)
  const maxReconnectAttempts = 5

  // Virtuoso 滚动辅助
  const scrollToBottom = () => {
    setTimeout(() => {
      if (msgListRef.current) {
        try {
          msgListRef.current.scrollToIndex({ index: 'LAST', behavior: 'smooth' })
        } catch {
          msgListRef.current.scrollToIndex({ index: 999999, behavior: 'smooth' })
        }
      }
    }, 50)
  }

  useEffect(() => {
    userRef.current = user
    currentConvRef.current = currentConv
    convsRef.current = convs
  }, [user, currentConv, convs])

  // 检查网络状态
  useEffect(() => {
    const handleOnline = () => setNetworkStatus('online')
    const handleOffline = () => setNetworkStatus('offline')
    
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  // ============ 桌面通知初始化 ============
  useEffect(() => {
    const requestNotificationPermission = async () => {
      if ('Notification' in window) {
        const permission = await Notification.requestPermission()
        setNotificationPermission(permission)
        console.log('通知权限状态:', permission)
      }
    }

    const handleVisibilityChange = () => {
      const visible = !document.hidden
      setIsPageVisible(visible)
      console.log('页面可见性:', visible ? '前台' : '后台')
    }

    requestNotificationPermission()
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [])

  // 登录
  const login = async (username, password) => {
    const normalizedUsername = username.trim()
    if (!normalizedUsername) return Toast.show('请输入用户名')
    if (!password) return Toast.show('请输入密码')
    
    setIsLoading(true)
    try {
      const res = await axios.post(`${API}/login`, 
        new URLSearchParams({ username: normalizedUsername, password }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      )
      
      if (res.data.id) {
        const userData = { 
          id: res.data.id, 
          username: res.data.username,
          nickname: res.data.nickname || res.data.username, 
          avatar: res.data.avatar 
        }
        setUser(userData)
        localStorage.setItem('user', JSON.stringify(userData))
        if (res.data.access_token) {
          setToken(res.data.access_token)
          localStorage.setItem('token', res.data.access_token)
        }
        if (res.data.refresh_token) {
          setRefreshToken(res.data.refresh_token)
          localStorage.setItem('refreshToken', res.data.refresh_token)
        }
        setLoginPassword('')
        Toast.show('登录成功')
      } else {
        Toast.show(res.data.msg || '登录失败')
      }
    } catch (e) {
      console.error('登录失败:', e)
      const message = e.response?.data?.msg || e.response?.data?.detail || '登录失败，请检查网络连接'
      Toast.show(message)
    } finally {
      setIsLoading(false)
    }
  }

  // 滑动验证相关函数
  const handleSliderStart = () => {
    setSliderVerified(false)
    // 添加全局事件监听
    document.addEventListener('mousemove', handleSliderMove)
    document.addEventListener('mouseup', handleSliderEnd)
    document.addEventListener('touchmove', handleSliderTouchMove)
    document.addEventListener('touchend', handleSliderEnd)
  }

  const handleSliderMove = (e) => {
    const track = document.querySelector('.slider-track')
    if (!track) return
    const maxPosition = track.offsetWidth - 44
    const rect = track.getBoundingClientRect()
    const x = e.clientX - rect.left
    const newPosition = Math.max(0, Math.min(x, maxPosition))
    setSliderPosition(newPosition)
  }

  const handleSliderTouchMove = (e) => {
    const track = document.querySelector('.slider-track')
    if (!track) return
    const maxPosition = track.offsetWidth - 44
    const rect = track.getBoundingClientRect()
    const x = e.touches[0].clientX - rect.left
    const newPosition = Math.max(0, Math.min(x, maxPosition))
    setSliderPosition(newPosition)
  }

  const handleSliderEnd = () => {
    // 移除全局事件监听
    document.removeEventListener('mousemove', handleSliderMove)
    document.removeEventListener('mouseup', handleSliderEnd)
    document.removeEventListener('touchmove', handleSliderTouchMove)
    document.removeEventListener('touchend', handleSliderEnd)
    
    if (sliderPosition > 200) {
      setSliderVerified(true)
      setSliderPosition(220)
    } else {
      setSliderPosition(0)
    }
  }

  // 注册函数
  const register = async () => {
    if (!registerUsername.trim()) return Toast.show('请输入用户名')
    if (!registerPassword) return Toast.show('请输入密码')
    if (registerPassword !== registerConfirmPassword) return Toast.show('两次输入的密码不一致')
    if (!sliderVerified) return Toast.show('请完成滑动验证')
    
    setIsLoading(true)
    try {
      // 生成头像
      const avatar = generateAvatar(registerUsername.trim())
      const res = await axios.post(`${API}/register`, 
        new URLSearchParams({ username: registerUsername.trim(), password: registerPassword, avatar: avatar }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      )
      if (res.data.code === 200) {
        Toast.show('注册成功，请登录')
        setShowRegister(false)
        setRegisterUsername('')
        setRegisterPassword('')
        setRegisterConfirmPassword('')
        setSliderVerified(false)
        setSliderPosition(0)
      } else {
        Toast.show(res.data.msg || '注册失败')
      }
    } catch (e) {
      console.error('注册失败:', e)
      Toast.show('注册失败，请检查网络连接')
    } finally {
      setIsLoading(false)
    }
  }

  // 获取会话列表
  const getConvs = useCallback(async () => {
    if (!user?.id) return
    try {
      const res = await axios.get(`${API}/conversations/${user.id}`)
      const data = res.data
      setConvs(data.conversations || data)
    } catch (e) {
      console.error('获取会话列表失败:', e)
    }
  }, [user?.id])

  // 获取好友列表
  const getFriends = useCallback(async () => {
    if (!user?.id) return
    try {
      const res = await axios.get(`${API}/friends/${user.id}`)
      const data = res.data
      if (data.code === 200 && data.friends) {
        setFriends(data.friends)
      }
    } catch (e) {
      console.error('获取好友列表失败:', e)
    }
  }, [user?.id])

  // 获取好友请求
  const getFriendRequests = useCallback(async () => {
    if (!user?.id) return
    try {
      const res = await axios.get(`${API}/friends/requests/${user.id}`)
      const data = res.data
      if (data.code === 200 && data.requests) {
        setFriendRequests(data.requests)
      }
    } catch (e) {
      console.error('获取好友请求失败:', e)
    }
  }, [user?.id])

  // 获取所有用户
  const getAllUsers = useCallback(async () => {
    if (!user?.id) return
    try {
      const res = await axios.get(`${API}/users`)
      const data = res.data
      if (data.code === 200 && data.users) {
        setAllUsers(data.users.filter(u => u.id !== user.id))
      }
    } catch (e) {
      console.error('获取用户列表失败:', e)
    }
  }, [user?.id])

  // 获取历史消息
  const getMessages = useCallback(async (convId) => {
    if (!user?.id) return
    setIsLoading(true)
    try {
      const res = await axios.get(`${API}/messages/${convId}?user_id=${user.id}`)
      // 为每条消息添加 can_recall 字段
      const messagesWithRecall = res.data.map(msg => ({
        ...msg,
        can_recall: parseInt(msg.sender_id) === user.id
      }))
      // 确保语音消息的duration有值
      if (res.data[0]?.type === 'voice') {
        setTimeout(() => {
          // Virtuoso followOutput handles scrolling
        }, 100)
      }
      setMessages(messagesWithRecall)
      setTimeout(() => {
        // Virtuoso followOutput handles scrolling
      }, 100)
    } catch (e) {
      console.error('获取消息失败:', e)
      Toast.show('获取消息失败')
    } finally {
      setIsLoading(false)
    }
  }, [user?.id])

  // ============================================
  // 步骤7：连接WebSocket - 实时消息通讯
  // WebSocket提供全双工通讯，支持实时消息推送
  // ============================================
  const connectWS = useCallback(() => {
    if (!user?.id) return
    
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      return
    }

    const token = localStorage.getItem('token')
    if (!token) {
      console.log('WebSocket连接失败：缺少token')
      return
    }

    const ws = new WebSocket(`${WS_URL}/${user.id}?token=${token}`)
    wsRef.current = ws
    reconnectAttemptsRef.current = 0
    // 【讲解】WebSocket连接格式：ws://host/ws/{user_id}

    ws.onopen = () => {
      console.log('WebSocket连接成功')
      reconnectAttemptsRef.current = 0
      // 【讲解】连接成功，重置重连次数
    }

    // ============================================
    // 步骤8：接收WebSocket消息 - 处理各种消息类型
    // ============================================
    ws.onmessage = (e) => {
      try {
        const message = JSON.parse(e.data)
        // 【讲解】WebSocket消息是JSON格式
        
        if (message.type === 'recall') {
          // 【讲解】处理撤回通知
          const messageConvId = parseInt(message.conv_id)
          const currentConvId = parseInt(currentConvRef.current?.id)
          
          if (messageConvId === currentConvId && currentConvId) {
            setMessages(prev => {
              return prev.map(m => {
                if (String(m.id) === String(message.message_id)) {
                  return { ...m, recalled: true }
                }
                return m
              })
            })
          }
          return
        }
        
        if (message.type === 'friend_request') {
          Toast.show(`收到好友请求：${message.sender_name}`)
          getFriendRequests()
          return
        }

        if (message.type === 'call-offer') {
          handleIncomingCall(message)
          return
        }

        if (message.type === 'call-answer') {
          setCallStatus('connected')
          // 【讲解】设置远程SDP，建立WebRTC连接
          if (peerConnectionRef.current && message.sdp) {
            peerConnectionRef.current.setRemoteDescription(new RTCSessionDescription({
              type: 'answer',
              sdp: message.sdp
            }))
          }
          callTimerRef.current = setInterval(() => {
            setCallDuration(prev => prev + 1)
          }, 1000)
          return
        }

        if (message.type === 'call-end') {
          endCall()
          return
        }

        if (message.type === 'ice-candidate') {
          // 【讲解】交换ICE网络候选信息，用于NAT穿透
          if (peerConnectionRef.current && message.candidate) {
            peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(message.candidate))
          }
          return
        }

        if (message.conv_id && message.content) {
          const messageConvId = parseInt(message.conv_id)
          const currentConvId = parseInt(currentConvRef.current?.id)
          const currentUserId = parseInt(userRef.current?.id)

          if (messageConvId === currentConvId && currentConvId) {
            setMessages(prev => {
              // 检查是否已存在相同ID的消息
              const exists = prev.some(m => String(m.id) === String(message.id))
              if (exists) {
                return prev
              }
              
              // 检查是否是AI回复消息（sender_id === 999）
              const isAIMessage = parseInt(message.sender_id) === 999
              
              // 检查是否是自己发送的消息（发送者ID等于当前用户ID）
              const isSelfMessage = parseInt(message.sender_id) === currentUserId
              
              if (isAIMessage) {
                // AI回复：移除所有"AI正在思考..."的临时消息，添加真实回复
                const newMessages = prev.filter(m => {
                  // 过滤掉思考中的消息
                  if (m.isThinking || m.content === 'AI正在思考...') {
                    return false
                  }
                  return true
                })
                newMessages.push({ 
                  ...message, 
                  can_recall: false,
                  sender_id: 999,
                  isThinking: false
                })
                setTimeout(() => {
                  // Virtuoso followOutput handles scrolling
                }, 50)
                return newMessages
              }
              
              if (isSelfMessage) {
                // 尝试找到对应的临时消息并替换
                const tempIndex = prev.findIndex(m => m.isTemp && m.content === message.content && parseInt(m.conv_id) === messageConvId)
                if (tempIndex !== -1) {
                  const newMessages = [...prev]
                  newMessages[tempIndex] = {
                    ...message,
                    can_recall: true,
                    transcript: message.transcript || newMessages[tempIndex].transcript || ''
                  }
                  setTimeout(() => {
                    // Virtuoso followOutput handles scrolling
                  }, 50)
                  return newMessages
                }
              }
              
              // 添加新消息，保留语音消息字段
              const newMsg = { ...message, can_recall: isSelfMessage }
              if (message.type === 'voice') {
                newMsg.duration = message.duration || 0
                newMsg.audio_format = message.audio_format || ''
                newMsg.transcript = message.transcript || ''
              }
              const newMessages = [...prev, newMsg]
              setTimeout(() => {
                // Virtuoso followOutput handles scrolling
              }, 50)

              // ============ 桌面通知 ============
              if (!isSelfMessage) {
                const conv = convsRef.current.find(c => parseInt(c.id) === messageConvId)
                if (conv) {
                  let preview = ''
                  if (message.type === 'text') {
                    preview = message.content.length > 20 ? message.content.substring(0, 20) + '...' : message.content
                  } else if (message.type === 'voice') {
                    preview = `🎤 语音消息 ${message.duration || 0}秒`
                  } else if (message.type === 'image') {
                    preview = '🖼️ 图片消息'
                  } else {
                    preview = '📤 其他消息'
                  }
                  showDesktopNotification(conv.name || '未知会话', preview, messageConvId)
                }
              }

              return newMessages
            })
          } else {
            getConvs()
          }
        }
      } catch (e) {
        console.error('处理WebSocket消息失败:', e)
      }
    }

    ws.onerror = (error) => {
      console.error('WebSocket错误:', error)
    }

    ws.onclose = () => {
      wsRef.current = null
      reconnectAttemptsRef.current++
      if (reconnectAttemptsRef.current <= maxReconnectAttempts) {
        const delay = Math.pow(2, reconnectAttemptsRef.current) * 1000
        console.log(`WebSocket断开连接，${delay / 1000}秒后尝试重连...`)
        setTimeout(() => connectWS(), delay)
      } else {
        Toast.show('WebSocket连接失败，请刷新页面')
      }
    }
  }, [user?.id, getConvs, getFriendRequests])

  // 发送消息
  const sendMsg = () => {
    if (!msgContent.trim() || !currentConv || !wsRef.current) {
      if (!msgContent.trim()) Toast.show('请输入消息内容')
      return
    }
    
    const content = msgContent.trim()
    
    // 判断是否是AI助手会话
    const isAIConversation = currentConv.id === 999
    
    const sendTime = formatSendTime(new Date())
    wsRef.current.send(JSON.stringify({
      conv_id: currentConv.id,
      content,
      type: isAIConversation ? 'ai_text' : 'text',
      send_time: sendTime
    }))
    
    // 使用特殊前缀标记临时消息，便于后续替换
    const tempMsg = {
      id: `temp_${Date.now()}`,
      sender_id: user.id,
      content,
      type: 'text',
      conv_id: currentConv.id,
      can_recall: true,
      timestamp: Date.now(),
      send_time: sendTime,
      isTemp: true
    }
    setMessages(prev => {
      const newMessages = [...prev, tempMsg]
      
      // 如果是AI会话，添加"AI正在思考..."的提示
      if (isAIConversation) {
        const thinkingMsg = {
          id: `thinking_${Date.now()}`,
          sender_id: 999, // AI的ID
          content: 'AI正在思考...',
          type: 'text',
          conv_id: currentConv.id,
          can_recall: false,
          timestamp: Date.now(),
          isThinking: true
        }
        newMessages.push(thinkingMsg)
      }
      
      setTimeout(() => {
        // Virtuoso followOutput handles scrolling
      }, 50)
      return newMessages
    })
    setMsgContent('')
  }

  // 发送图片
  const sendImage = async (e) => {
    const file = e.target.files[0]
    if (!file || !currentConv || !wsRef.current) return
    
    if (!file.type.startsWith('image/')) {
      Toast.show('请选择图片文件')
      return
    }

    const reader = new FileReader()
    reader.onload = (event) => {
      const base64Data = event.target.result.split(',')[1]
      const sendTime = formatSendTime(new Date())
      
      wsRef.current.send(JSON.stringify({
        conv_id: currentConv.id,
        content: base64Data,
        type: 'image',
        send_time: sendTime
      }))
      
      const tempMsg = {
        id: Date.now(),
        sender_id: user.id,
        content: event.target.result,
        type: 'image',
        conv_id: currentConv.id,
        can_recall: true,
        timestamp: Date.now(),
        send_time: sendTime
      }
      setMessages(prev => {
        const newMessages = [...prev, tempMsg]
        setTimeout(() => {
          // Virtuoso followOutput handles scrolling
        }, 50)
        return newMessages
      })
    }
    reader.readAsDataURL(file)
  }

  // =============== 语音消息 ===============
  const convertToWav = async (inputBlob) => {
    return new Promise((resolve) => {
      try {
        const audioContext = new (window.AudioContext || window.webkitAudioContext)()
        const fileReader = new FileReader()
        
        fileReader.onload = async (e) => {
          try {
            const arrayBuffer = e.target.result
            const audioBuffer = await audioContext.decodeAudioData(arrayBuffer)
            
            const sampleRate = audioBuffer.sampleRate
            const numberOfChannels = audioBuffer.numberOfChannels
            const length = audioBuffer.length * numberOfChannels * 2 + 44
            const arrayBufferWav = new ArrayBuffer(length)
            const view = new DataView(arrayBufferWav)
            
            const writeString = (offset, string) => {
              for (let i = 0; i < string.length; i++) {
                view.setUint8(offset + i, string.charCodeAt(i))
              }
            }
            
            writeString(0, 'RIFF')
            view.setUint32(4, length - 8, true)
            writeString(8, 'WAVE')
            writeString(12, 'fmt ')
            view.setUint32(16, 16, true)
            view.setUint16(20, 1, true)
            view.setUint16(22, numberOfChannels, true)
            view.setUint32(24, sampleRate, true)
            view.setUint32(28, sampleRate * 2 * numberOfChannels, true)
            view.setUint16(32, numberOfChannels * 2, true)
            view.setUint16(34, 16, true)
            writeString(36, 'data')
            view.setUint32(40, length - 44, true)
            
            let offset = 44
            for (let i = 0; i < audioBuffer.length; i++) {
              for (let channel = 0; channel < numberOfChannels; channel++) {
                const sample = Math.max(-1, Math.min(1, audioBuffer.getChannelData(channel)[i]))
                const intSample = sample < 0 ? sample * 0x8000 : sample * 0x7FFF
                view.setInt16(offset, intSample, true)
                offset += 2
              }
            }
            
            const wavBlob = new Blob([arrayBufferWav], { type: 'audio/wav' })
            resolve(wavBlob)
          } catch (e) {
            console.error('音频转换失败:', e)
            resolve(inputBlob)
          }
        }
        
        fileReader.onerror = () => {
          console.error('读取音频文件失败')
          resolve(inputBlob)
        }
        
        fileReader.readAsArrayBuffer(inputBlob)
      } catch (e) {
        console.error('转换WAV失败:', e)
        resolve(inputBlob)
      }
    })
  }

  const getSpeechRecognition = () => {
    if (typeof window === 'undefined') return null
    return window.SpeechRecognition || window.webkitSpeechRecognition || null
  }

  const stopSpeechRecognition = () => {
    recordingActiveRef.current = false
    const recognition = recognitionRef.current
    if (!recognition) return

    recognition.onend = null
    try {
      recognition.stop()
    } catch (e) {
      try {
        recognition.abort()
      } catch {
        // ignore abort errors from already stopped recognizers
      }
    }
    recognitionRef.current = null
    setRecordingTranscriptStatus(prev => prev === 'listening' ? 'ready' : prev)
  }

  // ============================================
  // 步骤1：前端实时识别 - 录音时实时识别用户语音
  // 使用浏览器原生 SpeechRecognition API
  // ============================================
  const startSpeechRecognition = () => {
    // 获取浏览器支持的识别对象
    const SpeechRecognition = getSpeechRecognition()
    // 【讲解】getSpeechRecognition是封装函数，兼容不同浏览器前缀
    
    // 重置识别状态
    recordingTranscriptRef.current = ''
    finalTranscriptRef.current = ''
    setRecordingTranscript('')
    
    // 检查浏览器是否支持
    if (!SpeechRecognition) {
      setRecordingTranscriptStatus('unsupported')
      // 【讲解】当前浏览器不支持语音识别，提示用户
      return
    }
    
    // 创建识别实例
    const recognition = new SpeechRecognition()
    // 【讲解】创建 SpeechRecognition API 实例
    
    // 配置识别参数
    recognition.lang = 'zh-CN'        // 【讲解】设置识别语言为中文
    recognition.continuous = true        // 【讲解】开启连续识别
    recognition.interimResults = true    // 【讲解】开启实时返回中间结果（用户还在说的时候就显示文字）
    recognition.maxAlternatives = 1    // 【讲解】只返回一个最佳识别结果
    
    // 识别开始事件
    recognition.onstart = () => {
      setRecordingTranscriptStatus('listening')
      // 【讲解】识别已启动，显示正在识别状态
    }
    
    // ============================================
    // 步骤1.1：处理识别结果 - 核心识别到用户语音
    // ============================================
    recognition.onresult = (event) => {
      let interimTranscript = ''
      let finalTranscript = finalTranscriptRef.current
      
      // 遍历识别结果
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        const text = result[0]?.transcript || ''
        
        // 判断是否是最终结果
        if (result.isFinal) {
          finalTranscript += text
          // 【讲解】是最终识别结果，加入到最终文本
        } else {
          interimTranscript += text
          // 【讲解】是中间结果，实时显示给用户看
        }
      }
      
      // 保存最终结果
      finalTranscriptRef.current = finalTranscript
      // 合并最终结果和中间结果
      const mergedTranscript = `${finalTranscript}${interimTranscript}`.trim()
      recordingTranscriptRef.current = mergedTranscript
      setRecordingTranscript(mergedTranscript)
      // 【讲解】更新界面，实时显示识别到的文字
    }
    
    // 识别错误处理
    recognition.onerror = (event) => {
      if (event.error === 'aborted') return
      
      // 各种错误情况处理
      if (event.error === 'no-speech') {
        setRecordingTranscriptStatus('no-speech')
        // 【讲解】没有识别到语音，提示用户
        return
      }
      
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setRecordingTranscriptStatus('blocked')
        // 【讲解】浏览器权限被拒绝，或服务不可用
        return
      }
      
      console.error('语音识别失败:', event.error)
      setRecordingTranscriptStatus('error')
    }
    
    // 识别结束事件 - 自动重连保持识别连续
    recognition.onend = () => {
      if (!recordingActiveRef.current) {
        setRecordingTranscriptStatus(prev => prev === 'listening' ? 'ready' : prev)
        return
      }
      try {
        recognition.start()
        // 【讲解】识别结束后自动重启，保持连续识别
      } catch {
        setRecordingTranscriptStatus('ready')
      }
    }
    
    // 保存识别实例引用
    recognitionRef.current = recognition
    try {
      recognition.start()
      // 【讲解】启动识别
    } catch (e) {
      console.error('启动语音识别失败:', e)
      setRecordingTranscriptStatus('error')
    }
  }

  const cleanupRecordingResources = (stream) => {
    if (stream) {
      stream.getTracks().forEach(track => track.stop())
    }
    if (audioStreamRef.current && audioStreamRef.current !== stream) {
      audioStreamRef.current.getTracks().forEach(track => track.stop())
    }
    audioStreamRef.current = null

    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current)
      animationFrameRef.current = null
    }
    if (audioContextRef.current) {
      audioContextRef.current.close?.().catch(() => {})
      audioContextRef.current = null
    }
    analyserRef.current = null
    setRecordingVolume(0)
    setAudioWaveform([])
  }

  // ============================================
  // 步骤2：开始录音 - 用户点击录音按钮时启动
  // 同时启动录音和语音识别
  // ============================================
  const startRecording = async (event) => {
    event?.preventDefault?.()
    if (event?.pointerId !== undefined) {
      event.currentTarget?.setPointerCapture?.(event.pointerId)
    }
    if (recordingActiveRef.current || isRecording) return

    console.log('开始录音')
    try {
      // 检查各种前置条件
      if (!currentConv) {
        Toast.show('请先选择一个会话')
        return
      }
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        Toast.show('连接未就绪，请稍后再试')
        return
      }
      if (String(currentConv.id) === '999') {
        Toast.show('AI助手暂不支持语音消息')
        return
      }
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        Toast.show('当前浏览器不支持录音')
        return
      }
      
      // 初始化录音状态
      const requestId = recordingRequestIdRef.current + 1
      recordingRequestIdRef.current = requestId
      recordingActiveRef.current = true
      recordingStartedAtRef.current = Date.now()
      setRecordingTimer(0)
      setRecordingBlob(null)
      setShowRecordingPanel(false)
      setRecordingTranscript('')
      setRecordingTranscriptStatus('idle')
      audioChunksRef.current = []
      
      Toast.show('正在打开麦克风...')
      
      // ============================================
      // 步骤2.1：启动前端实时识别
      // ============================================
      startSpeechRecognition()
      // 【讲解】调用 startSpeechRecognition() 启动语音识别
      
      // ============================================
      // 步骤2.2：获取麦克风权限和音频流
      // ============================================
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,      // 【讲解】启用回声消除
          noiseSuppression: true,        // 【讲解】启用噪声抑制
          autoGainControl: true        // 【讲解】启用自动增益控制
        }
      })
      
      if (!recordingActiveRef.current || recordingRequestIdRef.current !== requestId) {
        cleanupRecordingResources(stream)
        return
      }
      
      console.log('获取麦克风成功，音轨数量:', stream.getTracks().length)
      audioStreamRef.current = stream
      
      // 设置音频可视化分析器
      const audioContext = new (window.AudioContext || window.webkitAudioContext)()
      audioContextRef.current = audioContext
      const source = audioContext.createMediaStreamSource(stream)
      const analyser = audioContext.createAnalyser()
      analyser.fftSize = 256
      source.connect(analyser)
      analyserRef.current = analyser
      
      // 选择支持的音频格式
      let mimeType = 'audio/webm;codecs=opus'
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = 'audio/webm'
      }
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = 'audio/mp4;codecs=aac'
      }
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = 'audio/ogg;codecs=opus'
      }
      // 【讲解】兼容多种浏览器，选择支持的最佳音频格式
      
      // ============================================
      // 步骤2.3：创建 MediaRecorder 录制音频
      // ============================================
      const mediaRecorder = new MediaRecorder(stream, { mimeType })
      mediaRecorderRef.current = mediaRecorder
      
      // 录音数据可用时保存数据块
      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          audioChunksRef.current.push(e.data)
          // 【讲解】把音频数据块暂存到数组
        }
      }
      
      // 录音停止时处理
      mediaRecorder.onstop = () => {
        console.log('录音停止，chunk数量:', audioChunksRef.current.length)
        if (audioChunksRef.current.length === 0) {
          console.error('没有录制到音频数据')
          setRecordingBlob(null)
          cleanupRecordingResources(stream)
          Toast.show('录音失败，没有录制到音频数据')
          return
        }
        
        // 把音频数据块合并成 Blob
        const blob = new Blob(audioChunksRef.current, { type: mimeType })
        const duration = Math.max(1, Math.round((Date.now() - recordingStartedAtRef.current) / 1000))
        console.log('录制的音频blob大小:', blob.size, 'bytes, type:', blob.type)
        setRecordingBlob(blob)
        setRecordingTimer(Math.min(duration, MAX_RECORDING_DURATION))
        cleanupRecordingResources(stream)
      }
      
      // 启动录音
      mediaRecorder.start(100)
      setIsRecording(true)
      
      // 更新音量可视化
      const updateVolume = () => {
        if (analyserRef.current && recordingActiveRef.current) {
          const dataArray = new Uint8Array(analyserRef.current.frequencyBinCount)
          analyserRef.current.getByteFrequencyData(dataArray)
          const average = dataArray.reduce((a, b) => a + b) / dataArray.length
          setRecordingVolume(average)
          setAudioWaveform(Array.from(dataArray).slice(0, 32))
          animationFrameRef.current = requestAnimationFrame(updateVolume)
        }
      }
      updateVolume()
      
      // 更新录音计时器
      recordingTimerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - recordingStartedAtRef.current) / 1000)
        if (elapsed >= MAX_RECORDING_DURATION) {
          stopRecording()
          Toast.show('录音已达到最大时长')
          setRecordingTimer(MAX_RECORDING_DURATION)
          return
        }
        setRecordingTimer(elapsed)
      }, 250)
    } catch (e) {
      recordingActiveRef.current = false
      cleanupRecordingResources()
      stopSpeechRecognition()
      console.error('无法获取麦克风权限:', e)
      Toast.show('无法获取麦克风权限，请在浏览器设置中允许')
    }
  }

  const stopRecording = (event) => {
    event?.preventDefault?.()
    if (!recordingActiveRef.current && !isRecording) return

    recordingActiveRef.current = false
    recordingRequestIdRef.current += 1
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
    }
    setIsRecording(false)
    clearInterval(recordingTimerRef.current)
    stopSpeechRecognition()
    setShowRecordingPanel(true)
  }

  const cancelRecording = (event) => {
    event?.preventDefault?.()
    recordingActiveRef.current = false
    recordingRequestIdRef.current += 1
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
    }
    setIsRecording(false)
    clearInterval(recordingTimerRef.current)
    setRecordingBlob(null)
    setShowRecordingPanel(false)
    setRecordingTimer(0)
    setRecordingTranscript('')
    setRecordingTranscriptStatus('idle')
    recordingTranscriptRef.current = ''
    finalTranscriptRef.current = ''
    audioChunksRef.current = []
    cleanupRecordingResources()
    stopSpeechRecognition()
  }

  const handleVoiceRecordClick = (event) => {
    if (recordingActiveRef.current || isRecording) {
      stopRecording(event)
    } else {
      startRecording(event)
    }
  }

  // ============ 桌面通知功能 ============
  const showDesktopNotification = (title, body, convId) => {
    if (!('Notification' in window)) {
      console.log('浏览器不支持通知功能')
      return
    }
    if (notificationPermission !== 'granted') {
      console.log('通知权限未授予')
      return
    }
    if (isPageVisible) {
      console.log('页面在前台，不显示通知')
      return
    }

    const notification = new Notification(title, {
      body: body,
      icon: 'https://cdn-icons-png.flaticon.com/512/126/126497.png',
      data: { convId: convId },
      tag: `chat-${convId}`,
      renotify: true
    })

    notification.onclick = (event) => {
      event.preventDefault()
      window.focus()
      const conv = convsRef.current.find(c => parseInt(c.id) === parseInt(convId))
      if (conv) {
        handleConvClick(conv)
      }
      notification.close()
    }

    setTimeout(() => {
      notification.close()
    }, 5000)
  }

  // ============================================
  // 步骤3：发送语音消息 - 携带前端识别的文字
  // 通过 WebSocket 发送音频数据 + transcript 字段
  // ============================================
  const sendVoiceMessage = () => {
    if (!recordingBlob || !currentConv || !wsRef.current) return

    if (String(currentConv.id) === '999') {
      Toast.show('AI助手暂不支持语音消息')
      return
    }

    // 获取前端识别的文字
    const transcript = recordingTranscriptRef.current.trim()
    // 【讲解】从 recordingTranscriptRef 读取前端识别到的文字
    
    const reader = new FileReader()
    reader.onload = (event) => {
      const base64Data = event.target.result.split(',')[1]
      const duration = recordingTimer
      const sendTime = formatSendTime(new Date())

      // 通过 WebSocket 发送
      wsRef.current.send(JSON.stringify({
        conv_id: currentConv.id,
        content: base64Data,      // 【讲解】音频的 Base64 编码数据
        type: 'voice',            // 【讲解】消息类型是语音
        format: recordingBlob.type,    // 【讲解】音频格式
        duration: duration,        // 【讲解】音频时长
        transcript,                // ⭐【讲解】重点！携带前端识别的文字结果
        send_time: sendTime
      }))

      const tempMsg = {
        id: `temp_${Date.now()}`,
        sender_id: user.id,
        content: base64Data,
        type: 'voice',
        conv_id: currentConv.id,
        can_recall: true,
        timestamp: Date.now(),
        duration: duration,
        audio_format: recordingBlob.type,
        transcript,
        send_time: sendTime,
        isTemp: true
      }
      setMessages(prev => {
        const newMessages = [...prev, tempMsg]
        setTimeout(() => {
          // Virtuoso followOutput handles scrolling
        }, 50)
        return newMessages
      })
    }
    reader.readAsDataURL(recordingBlob)

    setRecordingBlob(null)
    setShowRecordingPanel(false)
    setRecordingTimer(0)
    setRecordingTranscript('')
    setRecordingTranscriptStatus('idle')
    recordingTranscriptRef.current = ''
    finalTranscriptRef.current = ''
    audioChunksRef.current = []
  }

  const playVoiceMessage = (msgId, audioBase64, audioFormat) => {
    if (currentlyPlaying === msgId && audioRef.current) {
      if (audioRef.current.paused) {
        audioRef.current.play().catch(e => {
          console.error('继续播放失败:', e)
        })
      } else {
        audioRef.current.pause()
      }
      return
    }

    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current = null
    }

    let mimeType = audioFormat || 'audio/webm'
    const audio = new Audio(`data:${mimeType};base64,${audioBase64}`)
    audioRef.current = audio
    audio.playbackRate = playbackSpeed

    audio.ontimeupdate = () => {
      if (audio.duration) {
        setPlayProgress((audio.currentTime / audio.duration) * 100)
      }
    }

    audio.onended = () => {
      setCurrentlyPlaying(null)
      setPlayProgress(0)
      audioRef.current = null
    }

    audio.onerror = () => {
      console.error('音频播放错误，尝试使用wav格式')
      const fallbackAudio = new Audio(`data:audio/wav;base64,${audioBase64}`)
      audioRef.current = fallbackAudio
      fallbackAudio.playbackRate = playbackSpeed
      
      fallbackAudio.onended = () => {
        setCurrentlyPlaying(null)
        setPlayProgress(0)
        audioRef.current = null
      }
      
      fallbackAudio.onerror = () => {
        console.error('wav格式也无法播放')
        setCurrentlyPlaying(null)
        setPlayProgress(0)
        audioRef.current = null
        Toast.show('音频播放失败')
      }
      
      fallbackAudio.play().catch(e => {
        console.error('wav播放失败:', e)
        setCurrentlyPlaying(null)
        setPlayProgress(0)
        audioRef.current = null
        Toast.show('音频播放失败')
      })
    }

    audio.play().catch(e => {
      console.error('播放失败:', e)
      setCurrentlyPlaying(null)
      setPlayProgress(0)
      audioRef.current = null
      Toast.show('音频播放失败')
    })

    setCurrentlyPlaying(msgId)
    setPlayProgress(0)
  }

  const playAudioWithFallback = (msgId, audioBase64, audioFormat) => {
    if (currentlyPlaying === msgId && audioRef.current) {
      if (audioRef.current.paused) {
        audioRef.current.play().catch(e => console.error('继续播放失败:', e))
      } else {
        audioRef.current.pause()
      }
      return
    }

    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current = null
    }

    const formatsToTry = [
      audioFormat || 'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4;codecs=aac',
      'audio/mpeg',
      'audio/ogg;codecs=opus',
      'audio/wav'
    ]

    const tryFormat = (index) => {
      if (index >= formatsToTry.length) {
        console.error('所有音频格式都无法播放')
        setCurrentlyPlaying(null)
        setPlayProgress(0)
        audioRef.current = null
        Toast.show('音频播放失败')
        return
      }

      const mimeType = formatsToTry[index]
      console.log(`尝试音频格式: ${mimeType}`)

      try {
        const audio = new Audio(`data:${mimeType};base64,${audioBase64}`)
        audioRef.current = audio
        audio.playbackRate = playbackSpeed

        audio.ontimeupdate = () => {
          if (audio.duration) {
            setPlayProgress((audio.currentTime / audio.duration) * 100)
          }
        }

        audio.onended = () => {
          setCurrentlyPlaying(null)
          setPlayProgress(0)
          audioRef.current = null
        }

        audio.onerror = () => {
          console.error(`格式 ${mimeType} 失败，尝试下一个`)
          audioRef.current = null
          tryFormat(index + 1)
        }

        audio.play().catch(() => {
          audioRef.current = null
          tryFormat(index + 1)
        })
      } catch (e) {
        console.error(`创建音频对象失败:`, e)
        tryFormat(index + 1)
      }
    }

    setCurrentlyPlaying(msgId)
    tryFormat(0)
  }

  const togglePlaybackSpeed = () => {
    const speeds = [1, 1.25, 1.5, 2]
    const currentIndex = speeds.indexOf(playbackSpeed)
    const nextIndex = (currentIndex + 1) % speeds.length
    setPlaybackSpeed(speeds[nextIndex])
    if (audioRef.current) {
      audioRef.current.playbackRate = speeds[nextIndex]
    }
    Toast.show(`播放速度: ${speeds[nextIndex]}x`)
  }

  const seekAudio = (e, msgId) => {
    if (!audioRef.current || currentlyPlaying !== msgId) return
    
    const rect = e.currentTarget.getBoundingClientRect()
    const clickX = e.clientX - rect.left
    const percentage = clickX / rect.width
    const duration = audioRef.current.duration
    
    if (duration && !isNaN(duration)) {
      audioRef.current.currentTime = percentage * duration
      setPlayProgress(percentage * 100)
    }
  }

  // ============================================
  // 步骤5：用户点击"转文字" - 检查三层保障
  // 优先级：前端识别 → 数据库保存 → 后端识别
  // ============================================
  const convertVoiceToText = async (msgId, audioBase64, audioFormat, transcript = '') => {
    // 优先级1：前端已识别的结果
    const savedTranscript = transcript?.trim()
    if (savedTranscript) {
      setVoiceToText(prev => ({
        ...prev,
        [msgId]: savedTranscript
      }))
      // 【讲解】前端已有识别结果，直接显示，不调用后端
      return
    }

    // 避免重复点击
    if (isConverting) {
      Toast.show('正在转换中，请稍候')
      return
    }

    setIsConverting(true)
    try {
      const mimeType = audioFormat || 'audio/webm'
      const numericMessageId = Number(msgId)
      const requestBody = {
        audio_base64: audioBase64,
        audio_format: mimeType
      }
      if (Number.isInteger(numericMessageId)) {
        requestBody.message_id = numericMessageId
        // 【讲解】携带消息ID，方便后端检查数据库
      }
      
      // 优先级2/3：调用后端识别
      const response = await fetch(`${API}/voice-to-text`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(requestBody)
      })
      
      const result = await response.json()
      if (result.code === 200 && result.text) {
        setVoiceToText(prev => ({
          ...prev,
          [msgId]: result.text
        }))
        setMessages(prev => prev.map(msg => (
          String(msg.id) === String(msgId) ? { ...msg, transcript: result.text } : msg
        )))
        setSearchedMessages(prev => prev.map(msg => (
          String(msg.id) === String(msgId) ? { ...msg, transcript: result.text } : msg
        )))
        Toast.show('转文字成功')
      } else {
        const message = result.code === 503
          ? '这条语音没有录音时识别出的文字；后端安装识别库后可补转'
          : (result.msg || '语音转文字服务暂不可用')
        Toast.show(message)
      }
    } catch (e) {
      console.error('语音转文字失败:', e)
      Toast.show('语音转文字失败，请检查网络连接')
    } finally {
      setIsConverting(false)
    }
  }

  const formatAudioTime = (seconds) => {
    const secs = Math.round(seconds)
    return `${Math.floor(secs / 60)}:${(secs % 60).toString().padStart(2, '0')}`
  }
  // =============== 语音消息结束 ===============

  // 添加表情
  const addEmoticon = (emoji) => {
    setMsgContent(prev => prev + emoji)
    setShowEmoticons(false)
  }

  // 撤回消息
  const recallMessage = async (msgId) => {
    if (!currentConv) return
    
    // 如果是临时消息（ID 以 temp_ 开头），直接从本地删除
    if (String(msgId).startsWith('temp_')) {
      setMessages(prev => prev.map(m => {
        if (m.id === msgId) {
          return { ...m, recalled: true }
        }
        return m
      }))
      Toast.show('消息已撤回')
      return
    }
    
    try {
      const res = await axios.post(`${API}/message/recall`, 
        new URLSearchParams({ message_id: msgId, user_id: user.id }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
      if (res.data.code === 200) {
        // 本地更新消息状态为撤回，而不是删除
        setMessages(prev => prev.map(m => {
          if (String(m.id) === String(msgId)) {
            return { ...m, recalled: true }
          }
          return m
        }))
        Toast.show('消息已撤回')
      } else {
        Toast.show(res.data.msg || '撤回失败')
      }
    } catch (e) {
      console.error('撤回消息失败:', e)
      Toast.show('撤回失败')
    }
  }

  // 删除对话
  const deleteConversation = async (convId) => {
    const id = convId || currentConv?.id
    if (!id) return
    
    try {
      const res = await axios.post(`${API}/conversations/delete`, 
        new URLSearchParams({ conv_id: id, user_id: user.id }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      )
      if (res.data.code === 200) {
        if (currentConv?.id === id) {
          setCurrentConv(null)
          setMessages([])
        }
        setShowDeleteConfirm(false)
        setDeleteConvId(null)
        setSelectedConvs([])
        setIsSelectMode(false)
        getConvs()
        Toast.show('对话已删除')
      } else {
        Toast.show(res.data.msg || '删除失败')
      }
    } catch (e) {
      console.error('删除对话失败:', e)
      Toast.show('删除失败')
    }
  }

  // 批量删除会话
  const deleteSelectedConversations = async () => {
    if (selectedConvs.length === 0) return
    
    try {
      for (const convId of selectedConvs) {
        await axios.post(`${API}/conversations/delete`, 
          new URLSearchParams({ conv_id: convId, user_id: user.id }),
          { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
        )
      }
      
      if (selectedConvs.includes(currentConv?.id)) {
        setCurrentConv(null)
        setMessages([])
      }
      setShowDeleteConfirm(false)
      setSelectedConvs([])
      setIsSelectMode(false)
      getConvs()
      Toast.show(`已删除 ${selectedConvs.length} 个对话`)
    } catch (e) {
      console.error('批量删除对话失败:', e)
      Toast.show('删除失败')
    }
  }

  // 删除单条消息
  const deleteMessage = async (msgId) => {
    if (!msgId || !currentConv) return
    
    try {
      const res = await axios.post(`${API}/messages/delete`, 
        new URLSearchParams({ message_ids: JSON.stringify([msgId]), user_id: user.id }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      )
      if (res.data.code === 200) {
        setMessages(prev => prev.filter(m => m.id !== msgId))
        Toast.show('消息已删除')
      } else {
        Toast.show(res.data.msg || '删除失败')
      }
    } catch (e) {
      console.error('删除消息失败:', e)
      Toast.show('删除失败')
    }
  }

  // 转发消息
  const forwardMessage = (msg) => {
    setForwardMsg(msg)
    setShowForward(true)
  }

  // 确认转发
  const confirmForward = async (targetConvId) => {
    if (!forwardMsg || !wsRef.current) return
    
    wsRef.current.send(JSON.stringify({
      conv_id: targetConvId,
      content: forwardMsg.content,
      type: forwardMsg.type,
      format: forwardMsg.audio_format || '',
      duration: forwardMsg.duration || 0,
      transcript: forwardMsg.transcript || ''
    }))
    
    setShowForward(false)
    setForwardMsg(null)
    Toast.show('消息已转发')
  }

  // 选择会话
  const selectConversation = useCallback((conv) => {
    setCurrentConv(conv)
    getMessages(conv.id)
    
    // 标记消息为已读
    if (conv.unread_count > 0 && user) {
      markMessagesAsRead(conv.id)
    }
  }, [getMessages])

  // 标记消息为已读
  const markMessagesAsRead = async (convId) => {
    try {
      await axios.post(`${API}/messages/read`, 
        new URLSearchParams({ conv_id: convId, user_id: user.id }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      )
      // 更新本地会话的未读计数
      setConvs(prev => prev.map(c => 
        c.id === convId ? { ...c, unread_count: 0 } : c
      ))
    } catch (e) {
      console.error('标记消息已读失败:', e)
    }
  }

  // 搜索消息
  const searchMessages = async () => {
    if (!searchMsgText.trim() || !currentConv) return
    
    try {
      const res = await axios.get(`${API}/messages/search`, {
        params: {
          conv_id: currentConv.id,
          keyword: searchMsgText.trim(),
          user_id: user.id
        }
      })
      if (res.data.code === 200) {
        setSearchedMessages(res.data.messages || res.data.data || [])
      }
    } catch (e) {
      console.error('搜索消息失败:', e)
    }
  }

  // 清除搜索
  const clearSearch = () => {
    setSearchMsgText('')
    setSearchedMessages([])
  }

  // 接受好友请求
  const acceptFriend = async (senderId) => {
    try {
      const res = await axios.post(`${API}/friends/accept`, 
        new URLSearchParams({ sender_id: senderId, receiver_id: user.id }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      )
      if (res.data.code === 200) {
        Toast.show('好友请求已接受')
        getFriendRequests()
        getFriends()
        getConvs()
      }
    } catch (e) {
      console.error('接受好友请求失败:', e)
    }
  }

  // 拒绝好友请求
  const rejectFriend = async (senderId) => {
    try {
      const res = await axios.post(`${API}/friends/reject`, 
        new URLSearchParams({ sender_id: senderId, receiver_id: user.id }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      )
      if (res.data.code === 200) {
        Toast.show('好友请求已拒绝')
        getFriendRequests()
      }
    } catch (e) {
      console.error('拒绝好友请求失败:', e)
    }
  }

  // 添加好友
  const sendFriendRequest = async (userId, username) => {
    try {
      const res = await axios.post(`${API}/friends/request`, 
        new URLSearchParams({ sender_id: user.id, receiver_id: userId }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      )
      if (res.data.code === 200) {
        Toast.show(`好友请求已发送给 ${username}`)
        setAddFriendUsername('')
        setSearchResults([])
      } else {
        Toast.show(res.data.msg || '发送失败')
      }
    } catch (e) {
      console.error('发送好友请求失败:', e)
      Toast.show('发送失败')
    }
  }

  const addFriend = async () => {
    if (!addFriendUsername.trim()) return Toast.show('请输入用户名')
    
    try {
      const res = await axios.post(`${API}/friends/request`, 
        new URLSearchParams({ sender_id: user.id, receiver_id: addFriendUsername.trim() }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      )
      if (res.data.code === 200) {
        Toast.show('好友请求已发送')
        setAddFriendUsername('')
        setShowAddFriendModal(false)
      } else {
        Toast.show(res.data.msg || '发送失败')
      }
    } catch (e) {
      console.error('发送好友请求失败:', e)
    }
  }

  // 创建群聊
  const createGroup = async () => {
    if (!groupName.trim()) return Toast.show('请输入群名称')
    if (selectedUsers.length < 2) return Toast.show('请选择至少2个成员')
    
    try {
      const res = await axios.post(`${API}/conversations/group`, 
        new URLSearchParams({ 
          name: groupName.trim(), 
          user_ids: JSON.stringify([user.id, ...selectedUsers])
        }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      )
      if (res.data.code === 200) {
        Toast.show('群聊创建成功')
        setShowCreateGroup(false)
        setGroupName('')
        setSelectedUsers([])
        getConvs()
      } else {
        Toast.show(res.data.msg || '创建失败')
      }
    } catch (e) {
      console.error('创建群聊失败:', e)
    }
  }

  // 切换用户选择状态
  const toggleUserSelect = (userId) => {
    setSelectedUsers(prev => 
      prev.includes(userId) 
        ? prev.filter(id => id !== userId)
        : [...prev, userId]
    )
  }

  // 分享名片
  const shareCard = (friend) => {
    setShareFriend(friend)
    setShowShareCard(true)
  }

  // 复制名片信息
  const copyCard = async () => {
    if (!shareFriend) return
    const cardInfo = `${shareFriend.username}\n微聊ID: ${shareFriend.id}`
    try {
      await navigator.clipboard.writeText(cardInfo)
      Toast.show('名片已复制')
      setShowShareCard(false)
    } catch (e) {
      Toast.show('复制失败')
    }
  }

  // 创建PeerConnection
  const createPeerConnection = () => {
    const config = {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
        { urls: 'stun:stun3.l.google.com:19302' },
        { urls: 'stun:stun4.l.google.com:19302' }
      ]
    }
    const pc = new RTCPeerConnection(config)
    
    pc.onicecandidate = (event) => {
      if (event.candidate && wsRef.current) {
        // 使用callingUser的ID或currentConv的ID作为会话ID
        const convId = callingUser?.id || currentConv?.id
        console.log('发送ICE候选:', event.candidate, '会话ID:', convId)
        if (convId) {
          wsRef.current.send(JSON.stringify({
            type: 'ice-candidate',
            conv_id: convId,
            from_user: user.id,
            candidate: event.candidate
          }))
        }
      }
    }
    
    pc.ontrack = (event) => {
      console.log('收到远程流:', event.streams[0])
      setRemoteStream(event.streams[0])
    }
    
    pc.onconnectionstatechange = () => {
      console.log('连接状态变化:', pc.connectionState)
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        Toast.show('通话已断开')
        endCall()
      } else if (pc.connectionState === 'connected') {
        console.log('WebRTC连接已建立')
      }
    }
    
    pc.oniceconnectionstatechange = () => {
      console.log('ICE连接状态:', pc.iceConnectionState)
    }
    
    return pc
  }

  // 强制释放所有媒体流
  const releaseAllMediaStreams = () => {
    console.log('=== 强制释放所有媒体流 ===')
    
    // 释放 localStream
    if (localStream) {
      localStream.getTracks().forEach(track => {
        if (track.readyState === 'live') {
          track.stop()
          console.log('已释放 localStream 轨道:', track.kind)
        }
      })
      setLocalStream(null)
    }
    
    // 释放 audioStreamRef (语音录制)
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach(track => {
        if (track.readyState === 'live') {
          track.stop()
          console.log('已释放 audioStreamRef 轨道:', track.kind)
        }
      })
      audioStreamRef.current = null
    }
    
    // 检查并释放所有活跃的媒体流
    navigator.mediaDevices.enumerateDevices().then(devices => {
      console.log('当前设备列表:', devices)
    }).catch(e => console.error('枚举设备失败:', e))
  }

  // 创建模拟视频流（用于测试）
  const createMockVideoStream = () => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 480
    const ctx = canvas.getContext('2d')
    
    // 绘制一个简单的动画
    let frame = 0
    const animate = () => {
      ctx.fillStyle = '#1a1a2e'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      
      // 绘制一些彩色圆圈
      for (let i = 0; i < 5; i++) {
        const x = (Math.sin(frame * 0.02 + i) * 200) + 320
        const y = (Math.cos(frame * 0.03 + i) * 150) + 240
        const radius = 30 + Math.sin(frame * 0.05 + i) * 10
        const hue = (frame * 2 + i * 72) % 360
        
        ctx.beginPath()
        ctx.arc(x, y, radius, 0, Math.PI * 2)
        ctx.fillStyle = `hsla(${hue}, 70%, 60%, 0.7)`
        ctx.fill()
      }
      
      // 绘制文字
      ctx.fillStyle = '#fff'
      ctx.font = '24px Arial'
      ctx.textAlign = 'center'
      ctx.fillText('模拟摄像头', 320, 240)
      
      frame++
      requestAnimationFrame(animate)
    }
    animate()
    
    // 创建视频流
    return canvas.captureStream(30)
  }

  // 获取本地媒体流
  const getLocalStream = async (videoEnabled) => {
    try {
      // 在获取新流之前，强制释放所有可能的流
      releaseAllMediaStreams()
      
      // 等待一小段时间确保设备完全释放
      await new Promise(resolve => setTimeout(resolve, 300))
      
      const constraints = {
        video: videoEnabled ? { width: 640, height: 480 } : false,
        audio: true
      }
      console.log('尝试获取媒体流，约束:', constraints)
      const stream = await navigator.mediaDevices.getUserMedia(constraints)
      console.log('媒体流获取成功，轨道数:', stream.getTracks().length)
      setLocalStream(stream)
      return stream
    } catch (e) {
      console.error('获取媒体流失败:', e)
      
      if (e.name === 'NotReadableError') {
        // 设备被占用，使用模拟流
        console.log('设备被占用，使用模拟视频流')
        let mockStream
        
        if (videoEnabled) {
          // 创建模拟视频流
          const videoStream = createMockVideoStream()
          // 创建模拟音频流（静音）
          const audioContext = new (window.AudioContext || window.webkitAudioContext)()
          const oscillator = audioContext.createOscillator()
          const gainNode = audioContext.createGain()
          gainNode.gain.value = 0 // 静音
          oscillator.connect(gainNode)
          gainNode.connect(audioContext.destination)
          oscillator.start()
          
          const audioStream = audioContext.createMediaStreamDestination().stream
          mockStream = new MediaStream([...videoStream.getTracks(), ...audioStream.getTracks()])
        } else {
          // 只有音频，创建静音流
          const audioContext = new (window.AudioContext || window.webkitAudioContext)()
          const oscillator = audioContext.createOscillator()
          const gainNode = audioContext.createGain()
          gainNode.gain.value = 0
          oscillator.connect(gainNode)
          gainNode.connect(audioContext.destination)
          oscillator.start()
          mockStream = audioContext.createMediaStreamDestination().stream
        }
        
        setLocalStream(mockStream)
        Toast.show('使用模拟摄像头进行测试')
        return mockStream
      } else if (e.name === 'PermissionDeniedError') {
        Toast.show('请在浏览器设置中允许摄像头/麦克风权限')
      } else {
        Toast.show('无法获取摄像头/麦克风权限')
      }
      return null
    }
  }

  // ============================================
  // 步骤1：发起通话 - 用户点击通话按钮时调用
  // type参数：'voice'表示语音通话，'video'表示视频通话
  // ============================================
  const startCall = async (type) => {
    console.log('=== 发起通话 ===')
    console.log('当前会话:', currentConv)
    console.log('WebSocket连接:', wsRef.current?.readyState)
    
    // 检查是否有当前会话
    if (!currentConv) {
      console.log('错误：当前会话为空')
      return
    }
    
    // 设置通话状态为"正在呼叫"
    setCallType(type)           // 【讲解】保存通话类型（语音/视频）
    setCallStatus('calling')    // 【讲解】UI显示"正在呼叫..."
    setCallingUser(currentConv) // 【讲解】保存对方用户信息
    setCallDuration(0)         // 【讲解】通话时长清零
    
    // ============================================
    // 步骤2：获取本地媒体流（摄像头/麦克风）
    // getUserMedia API获取音视频数据
    // ============================================
    const stream = await getLocalStream(type === 'video')
    // 【讲解】getLocalStream是封装好的函数，内部调用navigator.mediaDevices.getUserMedia
    // 【讲解】参数为true表示获取视频流，false表示只获取音频流
    
    if (!stream) {
      // 获取失败，提示用户检查权限
      console.log('错误：无法获取媒体流')
      Toast.show('无法获取摄像头/麦克风权限，请检查浏览器设置')
      setCallStatus('idle')
      setCallingUser(null)
      return
    }
    
    console.log('媒体流获取成功')
    
    // ============================================
    // 步骤3：创建WebRTC连接（RTCPeerConnection）
    // 建立P2P点对点连接的核心API
    // ============================================
    peerConnectionRef.current = createPeerConnection()
    // 【讲解】RTCPeerConnection是WebRTC的核心API，用于建立点对点连接
    // 【讲解】createPeerConnection是我们自己封装的函数，创建配置STUN/TURN服务器
    
    // 将本地媒体轨道添加到连接中
    stream.getTracks().forEach(track => {
      peerConnectionRef.current.addTrack(track, stream)
    })
    // 【讲解】getTracks()获取媒体流中的所有轨道（视频轨、音频轨）
    // 【讲解】addTrack()将轨道添加到连接中，对方就能收到
    
    console.log('PeerConnection创建成功')
    
    // ============================================
    // 步骤4：创建SDP Offer（会话描述协议）
    // 包含支持的编解码器、网络候选等信息
    // ============================================
    try {
      const offer = await peerConnectionRef.current.createOffer()
      // 【讲解】SDP = Session Description Protocol，会话描述协议
      // 【讲解】createOffer()生成呼叫方的会话描述，包含支持的编码器、网络候选等信息
      
      await peerConnectionRef.current.setLocalDescription(offer)
      // 【讲解】将生成的offer设置为本地描述
      console.log('SDP Offer创建成功:', offer.sdp?.substring(0, 100) + '...')
      
      // ============================================
      // 步骤5：通过WebSocket发送通话邀请
      // 信令传输通道，真正的音视频数据走P2P直连
      // ============================================
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        console.log('发送call-offer到服务器')
        
        wsRef.current.send(JSON.stringify({
          type: 'call-offer',           // 【讲解】消息类型，标识这是通话邀请
          conv_id: currentConv.id,      // 【讲解】会话ID，服务器据此找到被呼叫的人
          call_type: type,              // 【讲解】通话类型：语音还是视频
          from_user: user.id,           // 【讲解】发送者的用户ID
          sender_name: user.nickname || user.username || '用户', // 【讲解】发送者昵称
          sdp: offer.sdp                // 【讲解】携带SDP offer，对方需要用这个建立连接
        }))
        // 【讲解】WebSocket负责信令传输，真正的音视频数据不走服务器，而是直接P2P传输！
      } else {
        // WebSocket未连接
        console.log('错误：WebSocket未连接')
        Toast.show('连接异常，请刷新页面')
        endCall()
      }
    } catch (e) {
      console.error('创建SDP Offer失败:', e)
      Toast.show('通话建立失败')
      endCall()
    }
  }

  // ============================================
  // 步骤6：处理来电 - 收到对方的通话邀请时调用
  // message参数包含：call_type, sender_name, conv_id, sdp等
  // ============================================
  const handleIncomingCall = (message) => {
    // 设置通话类型和状态
    setCallType(message.call_type)      // 【讲解】保存通话类型
    setCallStatus('ringing')            // 【讲解】UI显示"正在响铃..."
    
    // 保存来电者信息
    setCallingUser({ 
      name: message.sender_name, 
      id: message.conv_id,  // 使用会话ID
      user_id: message.from_user  // 额外保存用户ID
    })
    // 【讲解】保存来电者的名字、ID等信息，用于显示
    
    setCallDuration(0) // 【讲解】通话时长清零
    
    // ============================================
    // 步骤7：创建PeerConnection并设置远程SDP
    // 接收方也需要创建PeerConnection来建立连接
    // ============================================
    peerConnectionRef.current = createPeerConnection()
    // 【讲解】接收方也需要创建PeerConnection
    
    if (message.sdp) {
      // 对方的SDP offer，设置为本地的远程描述
      peerConnectionRef.current.setRemoteDescription(new RTCSessionDescription({
        type: 'offer',      // 【讲解】这是offer，对方是呼叫方
        sdp: message.sdp    // 【讲解】对方的会话描述
      }))
      // 【讲解】setRemoteDescription告诉WebRTC：对方支持什么编码器、网络Candidate等
    }
    
    // ============================================
    // 步骤8：显示来电弹窗，等待用户操作
    // 用户可以选择"接听"或"拒绝"
    // ============================================
    Modal.alert({
      title: '来电',
      content: `${message.sender_name} 正在${message.call_type === 'video' ? '视频' : '语音'}通话`,
      // 【讲解】根据通话类型显示不同的提示文字
      
      actions: [
        { 
          text: '拒绝', 
          onPress: () => rejectCall()  // 【讲解】用户点击拒绝
        },
        { 
          text: '接听', 
          onPress: () => {
            acceptCallWithPermission(message.call_type === 'video')
            // 【讲解】用户点击接听，调用接听函数
          }
        }
      ]
    })
  }

  // ============================================
  // 步骤9：接听通话 - 用户点击"接听"按钮时调用
  // 先获取媒体流权限，再完成接听
  // ============================================
  const acceptCallWithPermission = async (videoEnabled) => {
    console.log('=== 接听通话（带权限获取）===')
    console.log('videoEnabled:', videoEnabled)
    
    try {
      // ============================================
      // 步骤10：获取本地媒体流（麦克风/摄像头）
      // 这一步会触发浏览器权限申请弹窗
      // ============================================
      const stream = await getLocalStream(videoEnabled)
      // 【讲解】获取本地媒体流，这会触发浏览器权限申请弹窗
      
      console.log('getLocalStream返回:', stream)
      
      if (!stream) {
        // 权限获取失败
        Toast.show('无法获取摄像头/麦克风权限，请检查浏览器权限设置')
        rejectCall()
        return
      }
      
      // 权限获取成功，调用真正的接听函数
      acceptCall(stream)
      // 【讲解】acceptCall是完成SDP answer创建和发送的函数
    } catch (e) {
      console.error('接听通话异常:', e)
      Toast.show('接听失败，请重试')
      rejectCall()
    }
  }

  // 接受通话（权限已经在点击接听时获取）
  const acceptCall = async (stream) => {
    console.log('=== 接受通话 ===')
    console.log('传入的stream:', stream)
    console.log('localStream状态:', localStream)
    
    setCallStatus('connected')
    try {
      // 使用传入的流参数，避免React状态异步更新的问题
      let localStreamRef = stream
      
      // 如果传入的流无效，尝试使用localStream状态
      if (!localStreamRef || typeof localStreamRef.getTracks !== 'function') {
        console.log('传入的stream无效，尝试使用localStream状态')
        localStreamRef = localStream
      }
      
      // 再次检查流是否有效
      if (!localStreamRef || typeof localStreamRef.getTracks !== 'function') {
        console.error('错误：本地流无效或未初始化')
        Toast.show('无法获取媒体流，请检查权限设置')
        rejectCall()
        return
      }
      
      console.log('本地流有效，准备添加到PeerConnection')
      
      // 如果PeerConnection还没创建，创建一个
      if (!peerConnectionRef.current) {
        peerConnectionRef.current = createPeerConnection()
        console.log('PeerConnection创建成功')
      }
      
      // 添加本地流到PeerConnection
      localStreamRef.getTracks().forEach(track => {
        peerConnectionRef.current.addTrack(track, localStreamRef)
      })
      console.log('本地流已添加到PeerConnection')
      
      // 创建SDP answer
      const answer = await peerConnectionRef.current.createAnswer()
      await peerConnectionRef.current.setLocalDescription(answer)
      console.log('SDP Answer创建成功')
      
      // 开始计时
      callTimerRef.current = setInterval(() => {
        setCallDuration(prev => prev + 1)
      }, 1000)
      
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && callingUser) {
        console.log('发送call-answer到服务器')
        wsRef.current.send(JSON.stringify({
          type: 'call-answer',
          conv_id: callingUser.id,
          from_user: user.id,
          sdp: answer.sdp
        }))
      }
    } catch (e) {
      console.error('接受通话失败:', e)
      Toast.show('通话建立失败')
      rejectCall()
    }
  }

  // 处理通话应答
  const handleCallAnswer = () => {
    setCallStatus('connected')
    callTimerRef.current = setInterval(() => {
      setCallDuration(prev => prev + 1)
    }, 1000)
  }

  // 处理ICE候选
  const handleIceCandidate = (message) => {
    if (peerConnectionRef.current && message.candidate) {
      peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(message.candidate))
    }
  }

  // 拒绝通话
  const rejectCall = () => {
    if (wsRef.current && callingUser) {
      wsRef.current.send(JSON.stringify({
        type: 'call-end',
        conv_id: callingUser.id,
        from_user: user.id
      }))
    }
    endCall()
  }

  // 结束通话
  const endCall = () => {
    // 发送挂断消息给对方
    if (wsRef.current && callingUser) {
      wsRef.current.send(JSON.stringify({
        type: 'call-end',
        conv_id: callingUser.id,
        from_user: user.id
      }))
    }
    
    setCallStatus('idle')
    setCallingUser(null)
    setCallDuration(0)
    
    // 停止计时器
    if (callTimerRef.current) {
      clearInterval(callTimerRef.current)
      callTimerRef.current = null
    }
    
    // 停止本地媒体流
    if (localStream) {
      localStream.getTracks().forEach(track => track.stop())
      setLocalStream(null)
    }
    setRemoteStream(null)
    
    // 关闭PeerConnection
    if (peerConnectionRef.current) {
      peerConnectionRef.current.close()
      peerConnectionRef.current = null
    }
  }

  // 切换静音
  const toggleMute = () => {
    if (localStream) {
      localStream.getAudioTracks().forEach(track => {
        track.enabled = !track.enabled
      })
      setIsMuted(!isMuted)
    }
  }

  // 切换视频
  const toggleVideo = () => {
    if (localStream) {
      localStream.getVideoTracks().forEach(track => {
        track.enabled = !track.enabled
      })
      setIsVideoOff(!isVideoOff)
    }
  }

  // 格式化通话时长
  const formatDuration = (seconds) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }

  // 退出登录
  const logout = () => {
    localStorage.removeItem('user')
    localStorage.removeItem('token')
    localStorage.removeItem('refreshToken')
    setToken(null)
    setRefreshToken(null)
    setUser(null)
    setConvs([])
    setCurrentConv(null)
    setMessages([])
    setFriends([])
    setFriendRequests([])
    if (wsRef.current) {
      wsRef.current.close()
      wsRef.current = null
    }
    Toast.show('已退出登录')
  }

  // 搜索过滤会话
  const filteredConvs = convs.filter(conv => 
    conv.name.toLowerCase().includes(searchText.toLowerCase())
  )

  // 搜索过滤好友
  const filteredFriends = friends.filter(friend => 
    friend.username.toLowerCase().includes(searchText.toLowerCase())
  )

  // 登录后初始化
  useEffect(() => {
    if (user) {
      getConvs()
      getFriends()
      getFriendRequests()
      getAllUsers()
      connectWS()
    }
  }, [user, getConvs, getFriends, getFriendRequests, getAllUsers, connectWS])

  // 自动登录
  useEffect(() => {
    const savedUser = localStorage.getItem('user')
    if (savedUser) {
      try {
        const parsedUser = JSON.parse(savedUser)
        const userData = {
          ...parsedUser,
          username: parsedUser.username || parsedUser.nickname || '',
          nickname: parsedUser.nickname || parsedUser.username || '用户'
        }
        localStorage.setItem('user', JSON.stringify(userData))
        setUser(userData)
      } catch (e) {
        console.error('解析用户数据失败:', e)
        localStorage.removeItem('user')
      }
    }
  }, [])

  useEffect(() => {
    return () => {
      // 组件卸载时释放所有媒体资源
      console.log('=== 组件卸载，释放媒体资源 ===')
      releaseAllMediaStreams()
      
      // 关闭PeerConnection
      if (peerConnectionRef.current) {
        peerConnectionRef.current.close()
        peerConnectionRef.current = null
      }
      
      // 停止所有计时器
      if (callTimerRef.current) {
        clearInterval(callTimerRef.current)
        callTimerRef.current = null
      }
      
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current)
        recordingTimerRef.current = null
      }
    }
  }, [])

  // 未登录显示登录/注册页
  if (!user) {
    return (
      <div className='login-page'>
        <div className='login-container'>
          {/* 登录表单 */}
          {!showRegister ? (
            <>
              <h2>微聊 - 登录</h2>
              <Input
                placeholder="输入用户名"
                value={loginUsername}
                onChange={setLoginUsername}
                onEnterPress={() => login(loginUsername, loginPassword)}
                clearable
                style={{ margin: '20px 0' }}
              />
              <Input
                type="password"
                placeholder="输入密码"
                value={loginPassword}
                onChange={setLoginPassword}
                onEnterPress={() => login(loginUsername, loginPassword)}
                clearable
                style={{ margin: '20px 0' }}
              />
              <Button
                block
                type="primary"
                onClick={() => login(loginUsername, loginPassword)}
                loading={isLoading}
                disabled={isLoading}
              >
                登录
              </Button>
              <p className="register-link" onClick={() => setShowRegister(true)}>
                还没有账号？点击注册
              </p>
            </>
          ) : (
            <>
              <h2>微聊 - 注册</h2>
              <Input 
                placeholder="输入用户名" 
                value={registerUsername} 
                onChange={setRegisterUsername} 
                style={{ margin: '12px 0' }} 
              />
              <Input 
                type="password" 
                placeholder="输入密码" 
                value={registerPassword} 
                onChange={setRegisterPassword} 
                style={{ margin: '12px 0' }} 
              />
              <Input 
                type="password" 
                placeholder="确认密码" 
                value={registerConfirmPassword} 
                onChange={setRegisterConfirmPassword} 
                style={{ margin: '12px 0' }} 
              />
              
              {/* 滑动验证 */}
              <div className="slider-container">
                <div className="slider-track">
                  <span className="slider-text">{sliderVerified ? '✓ 验证通过' : '← 请滑动验证'}</span>
                  <div 
                    className="slider-handle"
                    style={{ left: `${sliderPosition}px` }}
                    onMouseDown={handleSliderStart}
                    onTouchStart={handleSliderStart}
                  >
                    <span>→</span>
                  </div>
                </div>
              </div>
              
              <Button 
                block 
                type="primary" 
                onClick={register} 
                loading={isLoading}
                disabled={!sliderVerified}
              >
                注册
              </Button>
              <p className="register-link" onClick={() => {
                setShowRegister(false)
                setSliderVerified(false)
                setSliderPosition(0)
              }}>
                已有账号？点击登录
              </p>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="app-container">
      <div className="main-wrapper">
        <div className="left-panel">
          {/* 顶部状态栏 */}
          <div className="status-bar">
            <div className="network-indicator">
              {networkStatus === 'offline' && (
                <Badge dot color="red" />
              )}
              <span>{networkStatus === 'online' ? '在线' : '离线'}</span>
            </div>
            <span className="app-title">微聊</span>
          </div>

          {/* 搜索框 */}
          <div className="search-bar">
            <Input placeholder="搜索会话或联系人" value={searchText} onChange={setSearchText} />
          </div>

          {/* 标签切换 */}
          <div className="tabs">
            <button className={`tab ${activeTab === 'conversations' ? 'active' : ''}`} onClick={() => setActiveTab('conversations')}>
              会话
            </button>
            <button className={`tab ${activeTab === 'friends' ? 'active' : ''}`} onClick={() => setActiveTab('friends')}>
              联系人
              {friendRequests.length > 0 && <Badge content={friendRequests.length} className="tab-badge" />}
            </button>
          </div>

          {/* 内容区域 */}
          <div className="content-area">
            {/* 会话列表 */}
            {activeTab === 'conversations' && (
              <div className="conv-list">
                {isSelectMode && (
                  <div className="select-header">
                    <Button size="small" onClick={() => {
                      if (selectedConvs.length === filteredConvs.length) {
                        setSelectedConvs([])
                      } else {
                        setSelectedConvs(filteredConvs.map(c => c.id))
                      }
                    }}>
                      {selectedConvs.length === filteredConvs.length ? '取消全选' : '全选'}
                    </Button>
                    <Button size="small" color="danger" onClick={() => {
                      setShowDeleteConfirm(true)
                    }}>
                      删除 ({selectedConvs.length})
                    </Button>
                    <Button size="small" onClick={() => {
                      setIsSelectMode(false)
                      setSelectedConvs([])
                    }}>
                      取消
                    </Button>
                  </div>
                )}
                {filteredConvs.length > 0 || true ? (
                  <List>
                    {/* AI助手会话（固定显示） */}
                    <List.Item 
                      key="999"
                      onClick={() => {
                        if (!isSelectMode) {
                          selectConversation({ id: 999, name: 'AI智能助手', is_group: false })
                        }
                      }}
                      className={`${currentConv?.id === 999 ? 'active' : ''}`}
                    >
                      <div className="conv-info">
                        <div className="conv-name">🤖 AI智能助手</div>
                        <div className="conv-preview">智能问答，随时为您服务</div>
                      </div>
                      <div className="conv-actions">
                      </div>
                    </List.Item>
                    {/* 普通会话列表 */}
                    {filteredConvs.map(conv => (
                      <List.Item 
                        key={conv.id} 
                        onClick={() => {
                          if (isSelectMode) {
                            setSelectedConvs(prev => 
                              prev.includes(conv.id) 
                                ? prev.filter(id => id !== conv.id)
                                : [...prev, conv.id]
                            )
                          } else {
                            selectConversation(conv)
                          }
                        }}
                        className={`${currentConv?.id === conv.id ? 'active' : ''} ${isSelectMode && selectedConvs.includes(conv.id) ? 'selected' : ''}`}
                      >
                        {isSelectMode && (
                          <input 
                            type="checkbox" 
                            checked={selectedConvs.includes(conv.id)}
                            onChange={(e) => {
                              e.stopPropagation()
                              if (e.target.checked) {
                                setSelectedConvs(prev => [...prev, conv.id])
                              } else {
                                setSelectedConvs(prev => prev.filter(id => id !== conv.id))
                              }
                            }}
                            className="conv-checkbox"
                          />
                        )}
                        <div className="conv-info">
                          <div className="conv-name">{conv.name}</div>
                          {conv.last_message && (
                            <div className="conv-preview">
                              {conv.last_message_type === 'image' ? '[图片]' : conv.last_message}
                            </div>
                          )}
                        </div>
                        <div className="conv-actions">
                          {conv.unread_count > 0 && <Badge content={conv.unread_count} className="unread-badge" />}
                          {!isSelectMode && (
                            <button className="delete-conv-btn" onClick={(e) => {
                              e.stopPropagation()
                              setDeleteConvId(conv.id)
                              setShowDeleteConfirm(true)
                            }}>🗑️</button>
                          )}
                        </div>
                      </List.Item>
                    ))}
                  </List>
                ) : (
                  <div className="empty-state">
                    <p>暂无会话，可创建群组或添加好友</p>
                  </div>
                )}
              </div>
            )}

            {/* 联系人列表 */}
            {activeTab === 'friends' && (
              <div className="friends-list">
                {friendRequests.length > 0 && (
                  <div className="section">
                    <h3>好友请求 ({friendRequests.length})</h3>
                    <List>
                      {friendRequests.map(req => (
                        <List.Item key={req.id}>
                          <span>{req.username}</span>
                          <Space>
                            <Button size="small" onClick={() => acceptFriend(req.id)}>接受</Button>
                            <Button size="small" color="danger" onClick={() => rejectFriend(req.id)}>拒绝</Button>
                          </Space>
                        </List.Item>
                      ))}
                    </List>
                  </div>
                )}

                <div className="section">
                  <h3>我的好友 ({filteredFriends.length})</h3>
                  {filteredFriends.length > 0 ? (
                    <List>
                      {filteredFriends.map(friend => (
                        <List.Item 
                          key={friend.id} 
                          onClick={async () => {
                            const existingConv = convs.find(c => !c.is_group && c.name === friend.username)
                            if (existingConv) {
                              selectConversation(existingConv)
                            } else {
                              // 创建私聊会话
                              try {
                                const res = await axios.post(`${API}/conversations/private`,
                                  new URLSearchParams({ 
                                    user_id: user.id,
                                    friend_id: friend.id
                                  }),
                                  { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
                                )
                                if (res.data.code === 200) {
                                  // 刷新会话列表
                                  getConvs()
                                  // 进入会话
                                  selectConversation({
                                    id: res.data.conv_id,
                                    name: res.data.conv_name,
                                    is_group: false
                                  })
                                } else {
                                  Toast.show(res.data.msg || '创建会话失败')
                                }
                              } catch (e) {
                                console.error('创建私聊会话失败:', e)
                                Toast.show('创建会话失败')
                              }
                            }
                          }}
                          extra={
                            <Space>
                              <Button size="small" onClick={(e) => { e.stopPropagation(); shareCard(friend); }}>分享</Button>
                              <Button size="small" onClick={() => startCall('voice')}>📞</Button>
                            </Space>
                          }
                        >
                          {friend.username}
                        </List.Item>
                      ))}
                    </List>
                  ) : (
                    <div className="empty-state">
                      <p>暂无好友</p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 底部操作栏 */}
          <div className="bottom-bar">
            <Button size="small" shape="circle" icon={<span>+</span>} onClick={() => { getAllUsers(); setShowCreateGroup(true); }} className="bar-btn-create">
              <span className="btn-icon">👥</span>
            </Button>
            {activeTab === 'conversations' && (
              <Button size="small" onClick={() => setIsSelectMode(true)} className="bar-btn">
                <span className="btn-icon">🗑️</span>
                <span>批量删除</span>
              </Button>
            )}
            {activeTab === 'friends' && (
              <Button size="small" onClick={() => setShowAddFriendModal(true)} className="bar-btn">
                <span className="btn-icon">➕</span>
                <span>添加好友</span>
              </Button>
            )}
            <Button size="small" onClick={() => setShowGroupModal(true)} className="bar-btn">
              <span className="btn-icon">📁</span>
              <span>分组</span>
            </Button>
            <Button size="small" onClick={() => setShowProfile(true)} className="bar-btn">
              <span className="btn-icon">👤</span>
              <span>我</span>
            </Button>
          </div>
        </div>

        {/* 聊天面板 */}
        {currentConv && (
          <div className="right-panel">
            <div className="chat-panel">
              <div className="chat-header">
                <Button size="small" onClick={() => { clearSearch(); setCurrentConv(null); }}>← 返回</Button>
                <span className="chat-title">
  {currentConv.name}
  {(currentConv.is_group === true || currentConv.is_group === 'true') && currentConv.member_count != null && (
    <span className="member-count">({currentConv.member_count}人)</span>
  )}
</span>
                <Space className="chat-actions">
                  <Button size="small" onClick={() => startCall('voice')}>📞</Button>
                  <Button size="small" onClick={() => startCall('video')}>📹</Button>
                  <Button size="small" onClick={() => { setDeleteConvId(currentConv.id); setShowDeleteConfirm(true); }}>🗑️</Button>
                </Space>
              </div>
              
              {/* 消息搜索框 */}
              <div className="msg-search-bar">
                <Input
                  placeholder="搜索消息..."
                  value={searchMsgText}
                  onChange={setSearchMsgText}
                  onEnterPress={searchMessages}
                  clearable
                  onClear={clearSearch}
                />
              </div>
              
            {searchedMessages.length > 0 ? (
              <div className="msg-list">
                  searchedMessages.map((msg, idx) => (
                    <div
                      key={idx}
                      className={`msg-item ${msg.sender_id === user.id ? 'self' : 'other'}`}
                    >
                      {msg.type === 'image' ? (
                        <img src={`data:image/png;base64,${msg.content}`} className="msg-image" alt="图片消息" />
                      ) : msg.type === 'voice' ? (
                        <>
                          <div className={`voice-msg ${currentlyPlaying === `search_${idx}` ? 'playing' : ''}`}
                            onClick={() => playAudioWithFallback(`search_${idx}`, msg.content, msg.audio_format)}>
                            <div className="voice-play-icon">
                              {currentlyPlaying === `search_${idx}` ? '⏸' : '▶'}
                            </div>
                            <div className="voice-wave-container">
                              <div className="voice-progress-bar">
                                <div className="voice-progress-fill" style={{ width: `${currentlyPlaying === `search_${idx}` ? playProgress : 0}%` }}></div>
                              </div>
                              <div className="voice-wave-bars">
                                {Array.from({ length: 15 }).map((_, i) => (
                                  <span key={i} className="wave-bar" style={{ 
                                    height: `${10 + Math.sin(i * 0.8) * 10 + Math.random() * 10}px`,
                                    animationDelay: `${i * 0.08}s`
                                  }}></span>
                                ))}
                              </div>
                            </div>
                            <span className="voice-duration">{formatAudioTime(msg.duration || 0)}</span>
                          </div>
                          <div className="voice-actions">
                            <button className="voice-action-btn" onClick={(e) => {
                              e.stopPropagation()
                              togglePlaybackSpeed()
                            }}>
                              {playbackSpeed}x
                            </button>
                            <button className="voice-action-btn" onClick={(e) => {
                              e.stopPropagation()
                              convertVoiceToText(msg.id || `search_${idx}`, msg.content, msg.audio_format, msg.transcript)
                            }} disabled={isConverting}>
                              📝 {isConverting ? '转换中...' : (msg.transcript ? '查看文字' : '转文字')}
                            </button>
                          </div>
                          {(voiceToText[msg.id] || msg.transcript) && (
                            <div className="voice-text-preview">
                              <span className="voice-text-label">语音转文字：</span>
                              <span className="voice-text-content">{voiceToText[msg.id] || msg.transcript}</span>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="msg-content">{msg.content}</div>
                      )}
                    </div>
                  ))
              </div>
            ) : messages.length > 0 ? (
              <Virtuoso
                key={currentConv?.id}
                ref={msgListRef}
                style={{ height: '100%' }}
                className="msg-list"
                data={messages}
                initialTopMostItemIndex={messages.length - 1}
                followOutput="smooth"
                itemContent={(idx) => {
                    const msg = messages[idx]
                    const isSelf = parseInt(msg.sender_id) === parseInt(user.id)
                    // 获取头像：使用消息携带的头像，或根据用户名生成
                    let avatarSrc = msg.sender_avatar
                    if (!avatarSrc) {
                      avatarSrc = isSelf ? (user.avatar || generateAvatar(user.nickname || 'User')) : generateAvatar(msg.sender_username || 'User')
                    }
                    
                    return (
                      <div
                        key={msg.id || idx}
                        className={`msg-item ${isSelf ? 'self' : 'other'}`}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          const msgSenderId = parseInt(msg.sender_id)
                          const userId = parseInt(user.id)
                          if (msgSenderId === userId) {
                            const action = prompt(`消息操作:\n1. 撤回 (两分钟内)\n2. 转发\n3. 删除\n\n请输入数字选择操作:`)
                            if (action === '1') {
                              if (confirm('确定要撤回这条消息吗？')) {
                                recallMessage(msg.id)
                              }
                            } else if (action === '2') {
                              forwardMessage(msg)
                            } else if (action === '3') {
                              if (confirm('确定要删除这条消息吗？')) {
                                deleteMessage(msg.id)
                              }
                            }
                          }
                        }}
                      >
                        {/* 头像 */}
                        <img 
                          src={avatarSrc} 
                          className={`msg-avatar ${isSelf ? 'self-avatar' : 'other-avatar'}`} 
                          alt="头像" 
                        />
                        
                        {/* 消息内容容器 */}
                        <div className="msg-bubble-container">
                          {msg.recalled ? (
                            <div className="msg-recalled">
                              <span className="recalled-text">
                                {isSelf ? '你撤回了一条消息' : '对方撤回了一条消息'}
                              </span>
                            </div>
                          ) : (
                            <>
                              {msg.type === 'image' ? (
                                <img src={`data:image/png;base64,${msg.content}`} className="msg-image" alt="图片消息" />
                              ) : msg.type === 'voice' ? (
                                <>
                                  <div className={`voice-msg ${currentlyPlaying === msg.id ? 'playing' : ''}`}>
                                    <div className="voice-play-icon" onClick={() => playAudioWithFallback(msg.id, msg.content, msg.audio_format)}>
                                      {currentlyPlaying === msg.id ? '⏸' : '▶'}
                                    </div>
                                    <div className="voice-wave-container" onClick={(e) => seekAudio(e, msg.id)}>
                                      <div className="voice-progress-bar">
                                        <div className="voice-progress-fill" style={{ width: `${currentlyPlaying === msg.id ? playProgress : 0}%` }}></div>
                                      </div>
                                      <div className="voice-wave-bars">
                                        {Array.from({ length: 15 }).map((_, i) => (
                                          <span key={i} className="wave-bar" style={{ 
                                            height: `${10 + Math.sin(i * 0.8) * 10 + Math.random() * 10}px`,
                                            animationDelay: `${i * 0.08}s`
                                          }}></span>
                                        ))}
                                      </div>
                                    </div>
                                    <span className="voice-duration">{formatAudioTime(msg.duration || 0)}</span>
                                  </div>
                                  <div className="voice-actions">
                                    <button className="voice-action-btn" onClick={(e) => {
                                      e.stopPropagation()
                                      togglePlaybackSpeed()
                                    }}>
                                      {playbackSpeed}x
                                    </button>
                                    <button className="voice-action-btn" onClick={(e) => {
                                      e.stopPropagation()
                                      convertVoiceToText(msg.id, msg.content, msg.audio_format, msg.transcript)
                                    }} disabled={isConverting}>
                                      📝 {isConverting ? '转换中...' : (msg.transcript ? '查看文字' : '转文字')}
                                    </button>
                                  </div>
                                  {(voiceToText[msg.id] || msg.transcript) && (
                                    <div className="voice-text-preview">
                                      <span className="voice-text-label">语音转文字：</span>
                                      <span className="voice-text-content">{voiceToText[msg.id] || msg.transcript}</span>
                                    </div>
                                  )}
                                </>
                              ) : (
                                <div className="msg-content">{msg.content}</div>
                              )}
                              <div className={`msg-time ${isSelf ? 'self-time' : 'other-time'}`}>
                                {formatDisplayTime(msg.send_time || msg.timestamp || new Date())}
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    )
                  }
              }
            />
            ) : (
              <div className="empty-chat">
                <p>开始聊天吧</p>
              </div>
            )}
            <div className="msg-input-area">
                <Button size="small" onClick={() => setShowEmoticons(!showEmoticons)}>😊</Button>
                <label className="image-upload-btn">
                  📷
                  <input type="file" accept="image/*" onChange={sendImage} hidden />
                </label>
                <Button size="small" className={`voice-record-btn ${isRecording ? 'recording' : ''}`}
                  onClick={handleVoiceRecordClick}
                >
                  🎤
                </Button>
                <Input
                  placeholder="输入消息..."
                  value={msgContent}
                  onChange={setMsgContent}
                  onEnterPress={sendMsg}
                />
                <Button type="primary" onClick={sendMsg}>发送</Button>
              </div>

              {/* 录音状态面板 */}
              {isRecording && (
                <div className="recording-panel">
                  <div className="recording-indicator">
                    <span className="recording-dot"></span>
                    <span className="recording-text">录音中 {formatAudioTime(recordingTimer)}</span>
                  </div>
                  <div className="recording-volume-container">
                    <div className="volume-bar" style={{ height: `${Math.min(recordingVolume, 100)}%` }}></div>
                  </div>
                  <div className="recording-waveform">
                    {audioWaveform.map((value, index) => (
                      <div 
                        key={index} 
                        className="waveform-bar" 
                        style={{ height: `${(value / 255) * 100}%` }}
                      ></div>
                    ))}
                  </div>
                  <div className="recording-hint">再次点击麦克风或点完成</div>
                  {recordingTranscript && (
                    <div className="recording-transcript">{recordingTranscript}</div>
                  )}
                  {recordingTranscriptStatus === 'unsupported' && (
                    <div className="recording-transcript muted">实时文字不可用</div>
                  )}
                  {recordingTranscriptStatus === 'blocked' && (
                    <div className="recording-transcript muted">浏览器未允许语音识别，只会发送语音</div>
                  )}
                  {recordingTranscriptStatus === 'error' && (
                    <div className="recording-transcript muted">实时识别启动失败，只会发送语音</div>
                  )}
                  <div className="recording-actions">
                    <Button size="small" color="danger" onClick={cancelRecording}>取消</Button>
                    <Button size="small" type="primary" onClick={stopRecording}>完成</Button>
                  </div>
                </div>
              )}

              {/* 录音完成面板 */}
              {showRecordingPanel && recordingBlob && (
                <div className="recording-panel done">
                  <div className="recording-indicator">
                    <span className="recording-text">录音完成：{formatAudioTime(recordingTimer)}</span>
                  </div>
                  {recordingTranscript && (
                    <div className="recording-transcript done-text">{recordingTranscript}</div>
                  )}
                  {!recordingTranscript && recordingTranscriptStatus === 'unsupported' && (
                    <div className="recording-transcript muted">当前浏览器不支持实时转文字；后端安装识别库后才可补转。</div>
                  )}
                  {!recordingTranscript && recordingTranscriptStatus === 'blocked' && (
                    <div className="recording-transcript muted">语音识别权限未开启；本条语音不会保存文字。</div>
                  )}
                  {!recordingTranscript && recordingTranscriptStatus === 'no-speech' && (
                    <div className="recording-transcript muted">没有识别到清晰语音；本条语音不会保存文字。</div>
                  )}
                  {!recordingTranscript && recordingTranscriptStatus === 'error' && (
                    <div className="recording-transcript muted">实时转文字失败；后端安装识别库后才可补转。</div>
                  )}
                  <div className="recording-actions">
                    <Button size="small" color="danger" onClick={cancelRecording}>取消</Button>
                    <Button size="small" type="primary" onClick={sendVoiceMessage}>发送</Button>
                  </div>
                </div>
              )}
              
              {/* 表情选择器 */}
              {showEmoticons && (
                <div className="emoticon-panel">
                  {EMOTICONS.map((emoji, idx) => (
                    <button key={idx} className="emoticon-btn" onClick={() => addEmoticon(emoji)}>
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 空面板 */}
        {!currentConv && (
          <div className="right-panel">
            <div className="empty-panel">
              <div className="empty-content">
                <div className="empty-icon">💬</div>
                <p>请选择一个会话开始聊天</p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 网络状态提示 */}
      {networkStatus === 'offline' && (
        <div className="network-warning">
          ⚠️ 网络连接已断开
        </div>
      )}

      {/* ============================================ */}
      {/* 步骤11：渲染通话界面 - 通话状态不为idle时显示 */}
      {/* ============================================ */}
      {callStatus !== 'idle' && (
        <div className="call-overlay">
          <div className="call-panel">
            {/* 视频通话界面 - callType为'video'时显示 */}
            {callType === 'video' && (
              <div className="video-container">
                {/* ============================================ */}
                {/* 远程视频（大窗口）- 显示对方画面 */}
                {/* ============================================ */}
                <div className="remote-video">
                  {remoteStream ? (
                    <video 
                      ref={(el) => { if (el) el.srcObject = remoteStream }} 
                      // 【讲解】ref回调函数，将video元素和remoteStream绑定
                      // 【讲解】remoteStream是对方的媒体流
                      
                      autoPlay           // 【讲解】自动播放视频
                      playsInline        // 【讲解】在移动端内联播放，不全屏
                      className="video-element"
                    />
                  ) : (
                    // 等待对方连接时显示头像占位
                    <div className="video-placeholder">
                      <div className="avatar-large">{callingUser?.name?.charAt(0)}</div>
                      <p>{callStatus === 'calling' ? '正在呼叫...' : callStatus === 'ringing' ? '正在响铃...' : '等待对方连接...'}</p>
                    </div>
                  )}
                </div>
                
                {/* ============================================ */}
                {/* 本地视频（小窗口）- 显示自己画面 */}
                {/* ============================================ */}
                {localStream && (
                  <div className="local-video">
                    <video 
                      ref={(el) => { if (el) el.srcObject = localStream }} 
                      // 【讲解】localStream是自己的媒体流
                      
                      autoPlay 
                      playsInline 
                      muted              // 【讲解】muted=true表示本地静音，避免回音！
                      className="video-element small"
                    />
                  </div>
                )}
              </div>
            )}
            
            {/* ============================================ */}
            {/* 语音通话界面 - callType为'voice'时显示 */}
            {/* ============================================ */}
            {(callType === 'voice' || (callStatus !== 'idle' && !localStream)) && callType !== 'video' && (
              <div className="caller-info voice-call">
                <div className="caller-avatar">{callingUser?.name?.charAt(0)}</div>
                <h3>{callingUser?.name}</h3>
                <p>
                  {callStatus === 'calling' ? '正在呼叫...' : callStatus === 'ringing' ? '正在响铃...' : '通话中'}
                </p>
                {/* 通话时长 - 连接成功后显示 */}
                {callStatus === 'connected' && (
                  <p className="call-duration">{formatDuration(callDuration)}</p>
                )}
                {/* 语音通话时显示麦克风状态 */}
                {callStatus === 'connected' && localStream && (
                  <div className="mic-status">
                    <span className={isMuted ? 'muted' : 'active'}>
                      {isMuted ? '🔇 已静音' : '🎙️ 麦克风已开启'}
                    </span>
                  </div>
                )}
              </div>
            )}
            
            {/* 调试信息（开发时使用，上线时隐藏） */}
            <div className="debug-info" style={{ display: 'none' }}>
              <p>callStatus: {callStatus}</p>
              <p>callType: {callType}</p>
              <p>callingUser: {JSON.stringify(callingUser)}</p>
              <p>localStream: {localStream ? '存在' : '不存在'}</p>
            </div>
            
            {/* 视频通话时长显示 - 连接成功后显示 */}
            {callStatus === 'connected' && callType === 'video' && (
              <div className="caller-info video-call">
                <h3>{callingUser?.name}</h3>
                <p className="call-duration">{formatDuration(callDuration)}</p>
              </div>
            )}
            
            {/* 通话控制按钮 */}
            <div className="call-actions">
              {callStatus === 'ringing' && (
                <Space size="large">
                  <Button type="primary" size="large" onClick={() => acceptCallWithPermission(callType === 'video')}>📞 接听</Button>
                  <Button color="danger" size="large" onClick={rejectCall}>❌ 拒绝</Button>
                </Space>
              )}
              {callStatus === 'calling' && (
                <Button color="danger" size="large" onClick={endCall}>❌ 取消</Button>
              )}
              {callStatus === 'connected' && (
                <Space size="large">
                  <Button size="large" onClick={toggleMute}>
                    {isMuted ? '🔇 取消静音' : '🔊 静音'}
                  </Button>
                  {callType === 'video' && (
                    <Button size="large" onClick={toggleVideo}>
                      {isVideoOff ? '📹 开启摄像头' : '📷 关闭摄像头'}
                    </Button>
                  )}
                  <Button color="danger" size="large" onClick={endCall}>🔴 挂断</Button>
                </Space>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 分组管理弹窗 */}
      <Popup visible={showGroupModal} onClose={() => setShowGroupModal(false)}>
        <div className="group-modal">
          <div className="modal-header">
            <h3>分组管理</h3>
            <Button size="small" onClick={() => setShowGroupModal(false)} className="close-btn">✕</Button>
          </div>
          <div className="group-list">
            {friendGroups.map(group => (
              <div key={group.id} className="group-item">
                <div className="group-color" style={{ backgroundColor: group.color }}></div>
                <span className="group-name">{group.name}</span>
                <Button size="small" color="danger" onClick={() => {
                  if (friendGroups.length > 1) {
                    setFriendGroups(prev => prev.filter(g => g.id !== group.id))
                  } else {
                    Toast.show('至少保留一个分组')
                  }
                }}>删除</Button>
              </div>
            ))}
          </div>
          <div className="add-group">
            <Input 
              placeholder="输入新分组名称" 
              value={newGroupName}
              onChange={(value) => setNewGroupName(value)}
              style={{ marginBottom: 12 }}
            />
            <Button type="primary" block onClick={() => {
              if (newGroupName.trim()) {
                const colors = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#8b5cf6', '#ec4899', '#94a3b8']
                const newGroup = {
                  id: Date.now(),
                  name: newGroupName.trim(),
                  color: colors[friendGroups.length % colors.length]
                }
                setFriendGroups(prev => [...prev, newGroup])
                setNewGroupName('')
                Toast.show('分组创建成功')
              } else {
                Toast.show('请输入分组名称')
              }
            }}>添加分组</Button>
          </div>
        </div>
      </Popup>

      {/* 个人资料弹窗 */}
      <Popup visible={showProfile} onClose={() => setShowProfile(false)}>
        <div className="profile-modal">
          <div className="modal-header">
            <h3>个人资料</h3>
            <Button size="small" onClick={() => setShowProfile(false)} className="close-btn">✕</Button>
          </div>
          <div className="profile-info">
            <p>用户名: {user.nickname}</p>
            <p>用户ID: {user.id}</p>
          </div>
          <Button type="primary" onClick={logout} block>退出登录</Button>
        </div>
      </Popup>

      {/* 创建群聊弹窗 */}
      <Popup visible={showCreateGroup} onClose={() => setShowCreateGroup(false)}>
        <div className="group-modal">
          <div className="modal-header">
            <h3>创建群聊</h3>
            <Button size="small" onClick={() => setShowCreateGroup(false)} className="close-btn">✕</Button>
          </div>
          <Input placeholder="群名称" value={groupName} onChange={setGroupName} style={{ margin: '12px 0' }} />
          <div className="member-list">
            <h4>选择成员 ({selectedUsers.length}):</h4>
            {allUsers.map(u => (
              <div key={u.id} className={`member-item ${selectedUsers.includes(u.id) ? 'selected' : ''}`} onClick={() => toggleUserSelect(u.id)}>
                <span>{u.username}</span>
                {selectedUsers.includes(u.id) && <span className="check">✓</span>}
              </div>
            ))}
          </div>
          <Space>
            <Button onClick={() => setShowCreateGroup(false)}>取消</Button>
            <Button type="primary" onClick={createGroup}>创建群聊</Button>
          </Space>
        </div>
      </Popup>

      {/* 分享名片弹窗 */}
      <Popup visible={showShareCard} onClose={() => setShowShareCard(false)}>
        <div className="card-modal">
          <div className="modal-header">
            <h3>联系人名片</h3>
            <Button size="small" onClick={() => setShowShareCard(false)} className="close-btn">✕</Button>
          </div>
          {shareFriend && (
            <div className="card-info">
              <p>用户名: {shareFriend.username}</p>
              <p>用户ID: {shareFriend.id}</p>
            </div>
          )}
          <Space>
            <Button onClick={() => setShowShareCard(false)}>关闭</Button>
            <Button type="primary" onClick={copyCard}>复制名片</Button>
          </Space>
        </div>
      </Popup>

      {/* 转发消息弹窗 */}
      <Popup visible={showForward} onClose={() => setShowForward(false)}>
        <div className="forward-modal">
          <div className="modal-header">
            <h3>转发消息</h3>
            <Button size="small" onClick={() => setShowForward(false)} className="close-btn">✕</Button>
          </div>
          <div className="forward-list">
            {convs.filter(c => c.id !== forwardMsg?.conv_id).map(conv => (
              <div key={conv.id} className="forward-item" onClick={() => confirmForward(conv.id)}>
                {conv.name}
              </div>
            ))}
          </div>
        </div>
      </Popup>

      {/* 添加好友弹窗 */}
      <Popup visible={showAddFriendModal} onClose={() => setShowAddFriendModal(false)}>
        <div className="add-friend-modal">
          <div className="modal-header">
            <h3>添加好友</h3>
            <Button size="small" onClick={() => setShowAddFriendModal(false)} className="close-btn">✕</Button>
          </div>
          <Input 
            placeholder="搜索用户名..." 
            value={addFriendUsername} 
            onChange={async (value) => {
              setAddFriendUsername(value)
              if (value.trim()) {
                const res = await axios.get(`${API}/users/search?keyword=${value.trim()}`)
                if (res.data.code === 200) {
                  setSearchResults(res.data.data)
                }
              } else {
                setSearchResults([])
              }
            }} 
            style={{ margin: '12px 0' }}
          />
          {/* 搜索结果列表 */}
          {searchResults.length > 0 && (
            <div className="search-results">
              {searchResults.map(user => (
                <div key={user.id} className="search-result-item">
                  <div className="result-avatar">{user.username?.charAt(0)}</div>
                  <div className="result-info">
                    <p className="result-name">{user.username}</p>
                    <p className="result-id">ID: {user.id}</p>
                  </div>
                  <Button size="small" type="primary" onClick={() => sendFriendRequest(user.id, user.username)}>
                    添加
                  </Button>
                </div>
              ))}
            </div>
          )}
          {searchResults.length === 0 && addFriendUsername.trim() && (
            <p className="no-results">未找到用户 "{addFriendUsername}"</p>
          )}
          <Space>
            <Button onClick={() => setShowAddFriendModal(false)}>取消</Button>
            <Button type="primary" onClick={addFriend}>发送请求</Button>
          </Space>
        </div>
      </Popup>

      {/* 删除对话确认弹窗 */}
      <Popup visible={showDeleteConfirm} onClose={() => setShowDeleteConfirm(false)}>
        <div className="delete-modal">
          <h3>确认删除</h3>
          <p>
            {selectedConvs.length > 0 
              ? `确定要删除选中的 ${selectedConvs.length} 个对话吗？` 
              : '确定要删除此对话吗？消息将被清除。'
            }
          </p>
          <Space>
            <Button onClick={() => setShowDeleteConfirm(false)}>取消</Button>
            <Button color="danger" onClick={() => {
              if (selectedConvs.length > 0) {
                deleteSelectedConversations()
              } else {
                deleteConversation(deleteConvId)
              }
            }}>删除</Button>
          </Space>
        </div>
      </Popup>
    </div>
  )
}

export default App
