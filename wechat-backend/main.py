from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Path, HTTPException, Form, Request, Depends, Query, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel, validator
from typing import Dict, List, Optional
from pathlib import Path as FilePath
import sqlite3
import hashlib
import logging
import time
import os
from datetime import datetime, timedelta
import re
import json
import asyncio
import aiohttp
import sys
import jwt

LOCAL_VENDOR = FilePath(__file__).resolve().parent / "vendor"
if LOCAL_VENDOR.exists() and str(LOCAL_VENDOR) not in sys.path:
    sys.path.insert(0, str(LOCAL_VENDOR))
WHISPER_MODEL = os.getenv("WHISPER_MODEL", "tiny")
WHISPER_CACHE = os.getenv("WHISPER_CACHE", str(FilePath(__file__).resolve().parent / ".whisper-cache"))

# 配置日志
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
    handlers=[
        logging.FileHandler('wechat.log'),
        logging.StreamHandler()
    ]
)
logger = logging.getLogger(__name__)

app = FastAPI(title="微聊API", version="1.0.0")

# ---------------- JWT 认证配置 ----------------
SECRET_KEY = os.getenv("JWT_SECRET_KEY", "wechat-secret-key-change-in-production")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 15
REFRESH_TOKEN_EXPIRE_DAYS = 7

security_scheme = HTTPBearer()

def create_access_token(user_id: int, username: str) -> str:
    expire = datetime.utcnow() + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    payload = {"user_id": user_id, "username": username, "exp": expire, "type": "access"}
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)

def create_refresh_token(user_id: int, username: str) -> str:
    expire = datetime.utcnow() + timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS)
    payload = {"user_id": user_id, "username": username, "exp": expire, "type": "refresh"}
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)

def verify_token(token: str) -> dict:
    return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])

def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security_scheme)):
    try:
        payload = verify_token(credentials.credentials)
        return {"user_id": payload["user_id"], "username": payload["username"]}
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token已过期")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Token无效")

# ---------------- API限流配置 ----------------
RATE_LIMIT = {}
RATE_LIMIT_WINDOW = 60  # 60秒
RATE_LIMIT_MAX_REQUESTS = 100  # 每分钟最多100次请求

def check_rate_limit(client_ip: str) -> bool:
    current_time = time.time()
    if client_ip not in RATE_LIMIT:
        RATE_LIMIT[client_ip] = []
    
    RATE_LIMIT[client_ip] = [t for t in RATE_LIMIT[client_ip] if current_time - t < RATE_LIMIT_WINDOW]
    
    if len(RATE_LIMIT[client_ip]) >= RATE_LIMIT_MAX_REQUESTS:
        return False 
    RATE_LIMIT[client_ip].append(current_time)
    return True

# ---------------- 输入验证工具 ----------------
def validate_username(username: str) -> bool:
    if not username or len(username) < 1 or len(username) > 20:
        return False
    if not re.match(r'^[a-zA-Z0-9_\u4e00-\u9fa5]+$', username):
        return False
    return True

# ---------------- AI助手配置 ----------------
# DeepSeek AI接口配置
AI_API_KEY = os.getenv("DEEPSEEK_API_KEY", "")
# 数据库路径，通过环境变量 DB_PATH 指定持久化位置
DB_PATH = os.getenv("DB_PATH", "wechat.db")
  # 用户提供的API密钥
AI_API_URL = "https://api.deepseek.com/v1/chat/completions"
AI_MODEL = "deepseek-chat"

async def call_ai_api(prompt: str) -> str:
    """
    调用DeepSeek AI接口获取回复
    
    参数:
        prompt: 用户输入的问题
    
    返回:
        AI的回复内容
    """
    try:
        async with aiohttp.ClientSession() as session:
            headers = {
                "Content-Type": "application/json",
                "Authorization": f"Bearer {AI_API_KEY}"
            }
            
            payload = {
                "model": AI_MODEL,
                "messages": [
                    {
                        "role": "system",
                        "content": "你是一个智能助手，回答要简洁友好。"
                    },
                    {
                        "role": "user",
                        "content": prompt
                    }
                ],
                "temperature": 0.7,
                "max_tokens": 1024
            }
            
            print(f"=== 调用DeepSeek API ===")
            print(f"URL: {AI_API_URL}")
            print(f"Prompt: {prompt[:50]}...")
            
            async with session.post(AI_API_URL, headers=headers, json=payload) as response:
                print(f"响应状态码: {response.status}")
                
                if response.status == 200:
                    result = await response.json()
                    print(f"API响应: {json.dumps(result, ensure_ascii=False)[:200]}...")
                    
                    # 提取回复内容
                    if result.get("choices") and len(result["choices"]) > 0:
                        return result["choices"][0]["message"]["content"]
                    else:
                        return "抱歉，我无法回答这个问题。"
                else:
                    error_text = await response.text()
                    print(f"API错误: {error_text}")
                    return f"AI接口调用失败 (状态码: {response.status})，请稍后重试。"
                    
    except Exception as e:
        print(f"AI接口调用异常：{e}")
        return f"抱歉，AI服务暂时不可用：{str(e)}"

def validate_password(password: str) -> bool:
    if not password or len(password) < 6 or len(password) > 50:
        return False
    return True

def sanitize_input(text: str) -> str:
    if not text:
        return ""
    return text.strip()

# ---------------- 头像生成函数 ----------------
def generate_avatar(username, size=128):
    """
    生成随机头像，返回base64编码的图片
    使用SVG实现，不依赖PIL库
    """
    import hashlib
    import base64
    
    # 从用户名生成哈希值作为种子
    hash_val = hashlib.md5(username.encode()).hexdigest()
    
    # 从哈希值生成颜色
    r = int(hash_val[0:2], 16) % 128 + 100
    g = int(hash_val[2:4], 16) % 128 + 100
    b = int(hash_val[4:6], 16) % 128 + 100
    
    bg_color = f"rgb({r},{g},{b})"
    
    # 获取用户名首字母
    initial = username[0].upper() if username else '?'
    
    # 生成SVG
    cx = size // 2
    cy = size // 2
    radius = size // 3
    eye_radius = size // 15
    eye_offset = size // 6
    mouth_radius = size // 6
    mouth_y = cy + size // 10
    
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}">
        <rect width="100%" height="100%" fill="{bg_color}"/>
        <circle cx="{cx}" cy="{cy}" r="{radius}" fill="#FFE0BD"/>
        <circle cx="{cx - eye_offset}" cy="{cy - size//15}" r="{eye_radius}" fill="#333"/>
        <circle cx="{cx + eye_offset}" cy="{cy - size//15}" r="{eye_radius}" fill="#333"/>
        <path d="M {cx - mouth_radius} {mouth_y} A {mouth_radius} {mouth_radius} 0 0 0 {cx + mouth_radius} {mouth_y}" stroke="#333" stroke-width="3" fill="none"/>
        <text x="{cx}" y="{cy - size//6}" text-anchor="middle" dominant-baseline="middle" font-size="{size//3}px" fill="white" font-family="Arial, sans-serif">
            <tspan x="{cx}" y="{cy - size//6}" stroke="#333" stroke-width="1" dx="1" dy="1">{initial}</tspan>
            <tspan x="{cx}" y="{cy - size//6}" fill="white">{initial}</tspan>
        </text>
    </svg>'''
    
    svg_base64 = base64.b64encode(svg.encode()).decode()
    return f"data:image/svg+xml;base64,{svg_base64}"

# ---------------- 关键：跨域配置（必须放在最前面） ----------------
from fastapi.middleware.cors import CORSMiddleware

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["*"],
)

# ---------------- 全局异常处理 ----------------
@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    logger.error(f"HTTP错误: {exc.status_code} - {exc.detail}")
    return JSONResponse(
        status_code=exc.status_code,
        content={"code": exc.status_code, "msg": exc.detail}
    )

@app.exception_handler(Exception)
async def general_exception_handler(request: Request, exc: Exception):
    logger.error(f"服务器错误: {str(exc)}", exc_info=True)
    return JSONResponse(
        status_code=500,
        content={"code": 500, "msg": "服务器内部错误"}
    )

# ---------------- 请求中间件 ----------------
@app.middleware("http")
async def log_requests(request: Request, call_next):
    start_time = time.time()
    
    # 检查限流
    client_ip = request.client.host
    if not check_rate_limit(client_ip):
        logger.warning(f"IP {client_ip} 请求过于频繁")
        return JSONResponse(
            status_code=429,
            content={"code": 429, "msg": "请求过于频繁，请稍后再试"}
        )
    
    response = await call_next(request)
    
    process_time = time.time() - start_time
    logger.info(f"{request.method} {request.url} - {response.status_code} - {process_time:.2f}s")
    
    return response

# ---------------- 数据库初始化 ----------------
def init_db():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 用户表
    c.execute('''CREATE TABLE IF NOT EXISTS users
                 (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE)''')
    
    # 检查并添加 password 列（如果不存在）
    c.execute("PRAGMA table_info(users)")
    columns = [column[1] for column in c.fetchall()]
    if 'password' not in columns:
        c.execute("ALTER TABLE users ADD COLUMN password TEXT")
    # 检查并添加用户资料相关列
    if 'nickname' not in columns:
        c.execute("ALTER TABLE users ADD COLUMN nickname TEXT")
    if 'avatar' not in columns:
        c.execute("ALTER TABLE users ADD COLUMN avatar TEXT")
    if 'bio' not in columns:
        c.execute("ALTER TABLE users ADD COLUMN bio TEXT")
    if 'online_status' not in columns:
        c.execute("ALTER TABLE users ADD COLUMN online_status TEXT DEFAULT 'offline'")
    
    # 先确保基础表存在，再执行后续字段迁移
    c.execute('''CREATE TABLE IF NOT EXISTS conversations
                 (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, is_group BOOLEAN DEFAULT 0)''')
    c.execute('''CREATE TABLE IF NOT EXISTS messages
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  conv_id INTEGER,
                  sender_id INTEGER,
                  content TEXT,
                  type TEXT DEFAULT 'text',
                  recalled BOOLEAN DEFAULT 0,
                  audio_format TEXT DEFAULT '',
                  duration INTEGER DEFAULT 0,
                  transcript TEXT DEFAULT '',
                  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP)''')
    
    # 检查并添加 is_group 列到 conversations 表
    c.execute("PRAGMA table_info(conversations)")
    conv_columns = [column[1] for column in c.fetchall()]
    if 'is_group' not in conv_columns:
        c.execute("ALTER TABLE conversations ADD COLUMN is_group BOOLEAN DEFAULT 0")
    # 检查并添加 announcement 列到 conversations 表
    if 'announcement' not in conv_columns:
        c.execute("ALTER TABLE conversations ADD COLUMN announcement TEXT")
    
    # 检查并添加 type 列到 messages 表
    c.execute("PRAGMA table_info(messages)")
    msg_columns = [column[1] for column in c.fetchall()]
    if 'type' not in msg_columns:
        c.execute("ALTER TABLE messages ADD COLUMN type TEXT DEFAULT 'text'")
    # 检查并添加 recalled 列到 messages 表
    if 'recalled' not in msg_columns:
        c.execute("ALTER TABLE messages ADD COLUMN recalled BOOLEAN DEFAULT 0")
    # 检查并添加 audio_format 列到 messages 表（语音消息用）
    if 'audio_format' not in msg_columns:
        c.execute("ALTER TABLE messages ADD COLUMN audio_format TEXT DEFAULT ''")
    # 检查并添加 duration 列到 messages 表（语音消息时长）
    if 'duration' not in msg_columns:
        c.execute("ALTER TABLE messages ADD COLUMN duration INTEGER DEFAULT 0")
    # 检查并添加 transcript 列到 messages 表（语音转文字）
    if 'transcript' not in msg_columns:
        c.execute("ALTER TABLE messages ADD COLUMN transcript TEXT DEFAULT ''")
    
    # 检查并添加 avatar 列到 users 表
    c.execute("PRAGMA table_info(users)")
    user_columns = [column[1] for column in c.fetchall()]
    if 'avatar' not in user_columns:
        c.execute("ALTER TABLE users ADD COLUMN avatar TEXT")
    
    # 检查并创建好友表
    c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='friends'")
    if not c.fetchone():
        c.execute('''CREATE TABLE IF NOT EXISTS friends
                     (user_id1 INTEGER, user_id2 INTEGER, status TEXT DEFAULT 'pending',
                      remark TEXT,
                      PRIMARY KEY (user_id1, user_id2))''')
    else:
        # 检查并添加 remark 列到 friends 表
        c.execute("PRAGMA table_info(friends)")
        friend_columns = [column[1] for column in c.fetchall()]
        if 'remark' not in friend_columns:
            c.execute("ALTER TABLE friends ADD COLUMN remark TEXT")
    
    # 检查并创建好友分组表
    c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='friend_groups'")
    if not c.fetchone():
        c.execute('''CREATE TABLE IF NOT EXISTS friend_groups
                     (id INTEGER PRIMARY KEY AUTOINCREMENT,
                      user_id INTEGER NOT NULL,
                      name TEXT NOT NULL)''')
    
    # 检查并创建用户好友分组关联表
    c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='user_friend_group'")
    if not c.fetchone():
        c.execute('''CREATE TABLE IF NOT EXISTS user_friend_group
                     (group_id INTEGER NOT NULL,
                      friend_id INTEGER NOT NULL,
                      PRIMARY KEY (group_id, friend_id))''')
    
    # 会话表（支持群组）
    c.execute('''CREATE TABLE IF NOT EXISTS conversations
                 (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, is_group BOOLEAN DEFAULT 0)''')
    # 消息表
    c.execute('''CREATE TABLE IF NOT EXISTS messages
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  conv_id INTEGER,
                  sender_id INTEGER,
                  content TEXT,
                  type TEXT DEFAULT 'text',
                  recalled BOOLEAN DEFAULT 0,
                  audio_format TEXT DEFAULT '',
                  duration INTEGER DEFAULT 0,
                  transcript TEXT DEFAULT '',
                  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP)''')
    # 用户-会话关联表
    c.execute('''CREATE TABLE IF NOT EXISTS user_conversation
                 (user_id INTEGER, conv_id INTEGER, PRIMARY KEY (user_id, conv_id))''')
    # 消息状态表（已读/未读）
    c.execute('''CREATE TABLE IF NOT EXISTS message_status
                 (message_id INTEGER, user_id INTEGER, read BOOLEAN DEFAULT 0,
                  PRIMARY KEY (message_id, user_id))''')
    
    # 好友表
    c.execute('''CREATE TABLE IF NOT EXISTS friends
                 (user_id1 INTEGER, user_id2 INTEGER, status TEXT DEFAULT 'pending',
                  remark TEXT,
                  PRIMARY KEY (user_id1, user_id2))''')
    conn.commit()
    conn.close()

init_db()

# ---------------- 在线用户管理 ----------------
# 全局变量
# 存储格式：{user_id: [websocket1, websocket2, ...]}
active_connections: Dict[int, List[WebSocket]] = {}

# ---------------- 工具函数 ----------------
def hash_password(password: str) -> str:
    return hashlib.sha256(password.encode()).hexdigest()

# ---------------- 数据库工具函数 ----------------
def get_or_create_user(username: str, password: str = None, avatar: str = None) -> int:
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    try:
        c.execute("SELECT id FROM users WHERE username = ?", (username,))
        result = c.fetchone()
        if result:
            raise HTTPException(status_code=409, detail="用户名已存在，请直接登录")

        if not password:
            raise HTTPException(status_code=400, detail="新用户必须设置密码")
        hashed_password = hash_password(password)
        # 如果没有提供头像，则自动生成
        if not avatar:
            try:
                avatar = generate_avatar(username)
            except Exception as e:
                print(f"生成头像失败: {e}")
                avatar = None
        c.execute("INSERT INTO users (username, password, nickname, avatar) VALUES (?, ?, ?, ?)", (username, hashed_password, username, avatar))
        user_id = c.lastrowid
        conn.commit()
        return user_id
    finally:
        conn.close()

def authenticate_user(username: str, password: str) -> int:
    if not password:
        raise HTTPException(status_code=400, detail="请输入密码")

    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    try:
        c.execute("SELECT id, password FROM users WHERE username = ?", (username,))
        result = c.fetchone()
        if not result:
            raise HTTPException(status_code=404, detail="用户不存在，请先注册")

        user_id, db_password = result
        if not db_password:
            raise HTTPException(status_code=409, detail="该账号缺少密码，请重置密码后再登录")

        if hash_password(password) != db_password:
            raise HTTPException(status_code=401, detail="密码错误")

        return user_id
    finally:
        conn.close()

def get_all_existing_users(current_user_id: int) -> List[int]:
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute("SELECT id FROM users WHERE id != ?", (current_user_id,))
    user_ids = [row[0] for row in c.fetchall()]
    conn.close()
    return user_ids

def create_conversation_between(user1_id: int, user2_id: int) -> int:
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT uc1.conv_id FROM user_conversation uc1
                 JOIN user_conversation uc2 ON uc1.conv_id = uc2.conv_id
                 WHERE uc1.user_id = ? AND uc2.user_id = ?''', (user1_id, user2_id))
    result = c.fetchone()
    if result:
        conv_id = result[0]
    else:
        c.execute("SELECT username FROM users WHERE id = ?", (user2_id,))
        user2_name = c.fetchone()[0]
        c.execute("INSERT INTO conversations (name) VALUES (?)", (user2_name,))
        conv_id = c.lastrowid
        c.execute("INSERT INTO user_conversation (user_id, conv_id) VALUES (?, ?)", (user1_id, conv_id))
        c.execute("INSERT INTO user_conversation (user_id, conv_id) VALUES (?, ?)", (user2_id, conv_id))
    conn.commit()
    conn.close()
    return conv_id

def get_user_conversations(user_id: int) -> List[Dict]:
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 查询用户的所有会话
    c.execute('''
        SELECT c.id, c.name, c.is_group
        FROM conversations c
        JOIN user_conversation uc ON c.id = uc.conv_id
        WHERE uc.user_id = ?
    ''', (user_id,))
    conv_data = c.fetchall()
    
    convs = []
    for conv_id, name, is_group in conv_data:
        # 获取未读消息数
        c.execute('''
            SELECT COUNT(*) FROM messages m
            JOIN message_status ms ON m.id = ms.message_id
            WHERE m.conv_id = ? AND ms.user_id = ? AND ms.read = 0 AND m.sender_id != ?
        ''', (conv_id, user_id, user_id))
        unread_count = c.fetchone()[0]
        
        # 获取最后一条消息
        c.execute('''
            SELECT m.content, m.type, m.timestamp FROM messages m
            WHERE m.conv_id = ?
            ORDER BY m.timestamp DESC
            LIMIT 1
        ''', (conv_id,))
        last_message = c.fetchone()
        last_message_content = ""
        last_message_time = ""
        if last_message:
            content, msg_type, timestamp = last_message
            if msg_type == 'image':
                last_message_content = "[图片]"
            elif msg_type == 'voice':
                last_message_content = "[语音]"
            else:
                last_message_content = content[:20] + "..." if len(content) > 20 else content
            last_message_time = timestamp
        
        if is_group:
            # 群组会话，获取成员数量
            c.execute('''
                SELECT COUNT(*) FROM user_conversation
                WHERE conv_id = ?
            ''', (conv_id,))
            member_count = c.fetchone()[0]
            convs.append({"id": conv_id, "name": name, "is_group": True, "member_count": member_count, "last_message": last_message_content, "last_message_time": last_message_time, "unread_count": unread_count})
        else:
            # 私聊会话，获取对方用户名
            c.execute('''
                SELECT user_id FROM user_conversation
                WHERE conv_id = ? AND user_id != ?
            ''', (conv_id, user_id))
            other_user = c.fetchone()
            if other_user:
                c.execute("SELECT username FROM users WHERE id = ?", (other_user[0],))
                other_username = c.fetchone()[0]
                convs.append({"id": conv_id, "name": other_username, "is_group": False, "last_message": last_message_content, "last_message_time": last_message_time, "unread_count": unread_count})
    
    conn.close()
    return convs
# ============================================
# 步骤4：后端保存消息 - 保存识别结果到数据库
# transcript 字段存储前端识别的文字，避免重复识别
# ============================================
def save_message(conv_id: int, sender_id: int, content: str, msg_type: str = 'text', audio_format: str = '', duration: int = 0, transcript: str = '') -> int:
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    
    # 检查会话是否存在
    c.execute('''SELECT id FROM conversations WHERE id = ?''', (conv_id,))
    if not c.fetchone():
        conn.close()
        print(f"会话 {conv_id} 不存在，无法保存消息")
        return -1
    
    transcript = sanitize_input(transcript)[:2000] if transcript else ''
    c.execute('''INSERT INTO messages (conv_id, sender_id, content, type, audio_format, duration, transcript)
                 VALUES (?, ?, ?, ?, ?, ?, ?)''', (conv_id, sender_id, content, msg_type, audio_format, duration, transcript))
    # 【讲解】保存消息到数据库，transcript 字段存储识别结果
    message_id = c.lastrowid
    
    # 获取会话中的所有用户
    c.execute('''SELECT user_id FROM user_conversation
                 WHERE conv_id = ?''', (conv_id,))
    users = c.fetchall()
    
    # 为每个用户创建消息状态（发送者默认为已读）
    for (user_id,) in users:
        read = 1 if user_id == sender_id else 0
        c.execute('''INSERT INTO message_status (message_id, user_id, read)
                     VALUES (?, ?, ?)''', (message_id, user_id, read))
    
    conn.commit()
    conn.close()
    return message_id

def get_conversation_messages(conv_id: int, user_id: int = None) -> List[Dict]:
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT m.id, m.sender_id, m.content, m.type, m.recalled, m.audio_format, m.duration, m.transcript, u.username, u.avatar FROM messages m
                 LEFT JOIN users u ON m.sender_id = u.id
                 WHERE m.conv_id = ? ORDER BY m.timestamp''', (conv_id,))
    messages = []
    for row in c.fetchall():
        message_id, sender_id, content, msg_type, recalled, audio_format, duration, transcript, sender_username, sender_avatar = row
        message = {"id": message_id, "sender_id": sender_id, "content": content, "type": msg_type, "recalled": recalled, "conv_id": conv_id, "audio_format": audio_format, "duration": duration, "transcript": transcript or "", "sender_username": sender_username, "sender_avatar": sender_avatar}
        
        # 如果提供了用户ID，查询消息状态
        if user_id:
            c.execute('''SELECT read FROM message_status
                         WHERE message_id = ? AND user_id = ?''', (message_id, user_id))
            status = c.fetchone()
            message["read"] = status[0] if status else 0
        
        messages.append(message)
    conn.close()
    return messages

def get_conv_other_user(conv_id: int, current_user_id: int) -> Optional[int]:
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT user_id FROM user_conversation
                 WHERE conv_id = ? AND user_id != ?''', (conv_id, current_user_id))
    result = c.fetchone()
    conn.close()
    return result[0] if result else None

# ---------------- API接口 ----------------
# 处理浏览器OPTIONS预检请求（关键！）
@app.options("/{path:path}")
async def options_handler(path: str):
    return {"status": "ok"}

@app.post("/login")
async def login(username: str = Form(...), password: str = Form(...)):
    try:
        # 输入验证
        username = sanitize_input(username)
        if not validate_username(username):
            logger.warning(f"登录失败：用户名格式不正确 - {username}")
            raise HTTPException(status_code=400, detail="用户名格式不正确（3-20位字母、数字、下划线或中文）")
        
        if not validate_password(password):
            logger.warning(f"登录失败：密码格式不正确 - {username}")
            raise HTTPException(status_code=400, detail="密码长度必须在6-50位之间")
        
        user_id = authenticate_user(username, password)
        
        # 获取用户头像信息
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute("SELECT nickname, avatar FROM users WHERE id = ?", (user_id,))
        profile = c.fetchone()
        nickname = profile[0] if profile and profile[0] else username
        avatar = profile[1] if profile else None
        # 如果没有头像，生成一个
        if not avatar:
            try:
                avatar = generate_avatar(username)
                c.execute("UPDATE users SET avatar = ? WHERE id = ?", (avatar, user_id))
                conn.commit()
            except Exception as e:
                print(f"生成头像失败: {e}")
                avatar = None
        conn.close()
        
        logger.info(f"用户登录成功: {username} (ID: {user_id})")
        
        other_users = get_all_existing_users(user_id)
        for other_user_id in other_users:
            create_conversation_between(user_id, other_user_id)
        
        access_token = create_access_token(user_id, username)
        refresh_token = create_refresh_token(user_id, username)
        
        return {"id": user_id, "username": username, "nickname": nickname, "avatar": avatar, "access_token": access_token, "refresh_token": refresh_token}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"登录异常: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="登录失败，请稍后再试")

@app.post("/refresh")
async def refresh_access_token(refresh_token: str = Form(...)):
    try:
        payload = verify_token(refresh_token)
        if payload.get("type") != "refresh":
            raise HTTPException(status_code=401, detail="无效的refresh_token")
        new_access_token = create_access_token(payload["user_id"], payload["username"])
        return {"access_token": new_access_token}
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="refresh_token已过期，请重新登录")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="refresh_token无效")
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"刷新token异常: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="刷新token失败")

@app.post("/register")
async def register(username: str = Form(...), password: str = Form(...), avatar: str = Form(None)):
    try:
        # 输入验证
        username = sanitize_input(username)
        if not validate_username(username):
            logger.warning(f"注册失败：用户名格式不正确 - {username}")
            raise HTTPException(status_code=400, detail="用户名格式不正确（3-20位字母、数字、下划线或中文）")
        
        if not validate_password(password):
            logger.warning(f"注册失败：密码格式不正确 - {username}")
            raise HTTPException(status_code=400, detail="密码长度必须在6-50位之间")
        
        user_id = get_or_create_user(username, password, avatar)
        
        logger.info(f"用户注册成功: {username} (ID: {user_id})")
        
        # 注册成功后，与所有现有用户创建会话
        other_users = get_all_existing_users(user_id)
        for other_user_id in other_users:
            create_conversation_between(user_id, other_user_id)
        
        return {"id": user_id, "username": username, "msg": "注册成功"}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"注册异常: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="注册失败，请稍后再试")

@app.post("/conversations/group")
async def create_group(name: str = Form(...), user_ids: str = Form(...)):
    import json
    user_ids_list = json.loads(user_ids)
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 创建群组会话
    c.execute("INSERT INTO conversations (name, is_group) VALUES (?, ?)", (name, 1))
    conv_id = c.lastrowid
    # 添加所有用户到群组
    for user_id in user_ids_list:
        c.execute("INSERT INTO user_conversation (user_id, conv_id) VALUES (?, ?)", (user_id, conv_id))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "群组创建成功", "conv_id": conv_id}

# 获取群成员列表 API
@app.get("/group/members/{conv_id}")
async def get_group_members(conv_id: int = Path(..., gt=0)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 验证是否是群组会话
    c.execute("SELECT is_group FROM conversations WHERE id = ?", (conv_id,))
    result = c.fetchone()
    if not result or not result[0]:
        conn.close()
        return {"code": 400, "msg": "不是群组会话"}
    # 获取群成员
    c.execute('''SELECT u.id, u.username, u.nickname FROM users u
                 JOIN user_conversation uc ON u.id = uc.user_id
                 WHERE uc.conv_id = ?''', (conv_id,))
    members = []
    for row in c.fetchall():
        members.append({"id": row[0], "username": row[1], "nickname": row[2] or row[1]})
    conn.close()
    return {"code": 200, "members": members}

# 添加群成员 API
@app.post("/group/add-member")
async def add_group_member(conv_id: int = Form(...), user_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 验证是否是群组会话
    c.execute("SELECT is_group FROM conversations WHERE id = ?", (conv_id,))
    result = c.fetchone()
    if not result or not result[0]:
        conn.close()
        return {"code": 400, "msg": "不是群组会话"}
    # 检查用户是否已经在群中
    c.execute("SELECT * FROM user_conversation WHERE conv_id = ? AND user_id = ?", (conv_id, user_id))
    if c.fetchone():
        conn.close()
        return {"code": 400, "msg": "用户已经在群中"}
    # 添加用户到群组
    c.execute("INSERT INTO user_conversation (user_id, conv_id) VALUES (?, ?)", (user_id, conv_id))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "成员添加成功"}

# 移除群成员 API
@app.post("/group/remove-member")
async def remove_group_member(conv_id: int = Form(...), user_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 验证是否是群组会话
    c.execute("SELECT is_group FROM conversations WHERE id = ?", (conv_id,))
    result = c.fetchone()
    if not result or not result[0]:
        conn.close()
        return {"code": 400, "msg": "不是群组会话"}
    # 移除用户从群组
    c.execute("DELETE FROM user_conversation WHERE conv_id = ? AND user_id = ?", (conv_id, user_id))
    # 检查是否还有其他用户
    c.execute("SELECT COUNT(*) FROM user_conversation WHERE conv_id = ?", (conv_id,))
    count = c.fetchone()[0]
    if count == 0:
        # 如果没有其他用户，删除会话
        c.execute("DELETE FROM conversations WHERE id = ?", (conv_id,))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "成员移除成功"}

# 修改群公告 API
@app.post("/group/announcement")
async def update_group_announcement(conv_id: int = Form(...), announcement: str = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 验证是否是群组会话
    c.execute("SELECT is_group FROM conversations WHERE id = ?", (conv_id,))
    result = c.fetchone()
    if not result or not result[0]:
        conn.close()
        return {"code": 400, "msg": "不是群组会话"}
    # 更新群公告
    c.execute("UPDATE conversations SET announcement = ? WHERE id = ?", (announcement, conv_id))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "群公告更新成功"}

# 修改群名称 API
@app.post("/group/name")
async def update_group_name(conv_id: int = Form(...), name: str = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 验证是否是群组会话
    c.execute("SELECT is_group FROM conversations WHERE id = ?", (conv_id,))
    result = c.fetchone()
    if not result or not result[0]:
        conn.close()
        return {"code": 400, "msg": "不是群组会话"}
    # 更新群名称
    c.execute("UPDATE conversations SET name = ? WHERE id = ?", (name, conv_id))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "群名称更新成功"}

# 好友系统 API
@app.post("/friends/request")
async def send_friend_request(sender_id: int = Form(...), receiver_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 检查是否已经是好友或已发送请求
    c.execute('''SELECT * FROM friends WHERE 
                 (user_id1 = ? AND user_id2 = ?) OR (user_id1 = ? AND user_id2 = ?)''', 
              (sender_id, receiver_id, receiver_id, sender_id))
    if c.fetchone():
        conn.close()
        return {"code": 400, "msg": "已经是好友或已发送请求"}
    # 发送好友请求
    c.execute('''INSERT INTO friends (user_id1, user_id2, status) VALUES (?, ?, ?)''', 
              (sender_id, receiver_id, "pending"))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "好友请求已发送"}

@app.post("/friends/accept")
async def accept_friend_request(sender_id: int = Form(...), receiver_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 更新好友状态为已接受
    c.execute('''UPDATE friends SET status = ? WHERE user_id1 = ? AND user_id2 = ?''', 
              ("accepted", sender_id, receiver_id))
    conn.commit()
    # 创建聊天会话
    # 先检查是否已存在会话
    c.execute('''SELECT id FROM conversations c
                 JOIN user_conversation uc1 ON c.id = uc1.conv_id
                 JOIN user_conversation uc2 ON c.id = uc2.conv_id
                 WHERE uc1.user_id = ? AND uc2.user_id = ? AND c.is_group = 0''', 
              (sender_id, receiver_id))
    if not c.fetchone():
        # 创建新会话
        c.execute("INSERT INTO conversations (name, is_group) VALUES (?, ?)", ("", 0))
        conv_id = c.lastrowid
        c.execute("INSERT INTO user_conversation (user_id, conv_id) VALUES (?, ?)", (sender_id, conv_id))
        c.execute("INSERT INTO user_conversation (user_id, conv_id) VALUES (?, ?)", (receiver_id, conv_id))
        conn.commit()
    conn.close()
    return {"code": 200, "msg": "好友请求已接受"}

@app.post("/friends/reject")
async def reject_friend_request(sender_id: int = Form(...), receiver_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 删除好友请求
    c.execute('''DELETE FROM friends WHERE user_id1 = ? AND user_id2 = ? AND status = ?''', 
              (sender_id, receiver_id, "pending"))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "好友请求已拒绝"}

@app.post("/friends/delete")
async def delete_friend(friend_id: int = Form(...), user_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 删除好友关系
    c.execute('''DELETE FROM friends WHERE 
                 (user_id1 = ? AND user_id2 = ?) OR (user_id1 = ? AND user_id2 = ?)''', 
              (user_id, friend_id, friend_id, user_id))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "好友已删除"}

# 更新用户在线状态 API
@app.post("/user/online-status")
async def update_online_status(user_id: int = Form(...), status: str = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''UPDATE users SET online_status = ? WHERE id = ?''', (status, user_id))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "在线状态更新成功"}

# 添加/修改好友备注 API
@app.post("/friend/remark")
async def update_friend_remark(user_id: int = Form(...), friend_id: int = Form(...), remark: str = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 更新好友备注
    c.execute('''UPDATE friends SET remark = ? WHERE user_id1 = ? AND user_id2 = ?''', (remark, user_id, friend_id))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "好友备注更新成功"}

# 创建好友分组 API
@app.post("/friend-group/create")
async def create_friend_group(user_id: int = Form(...), name: str = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''INSERT INTO friend_groups (user_id, name) VALUES (?, ?)''', (user_id, name))
    group_id = c.lastrowid
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "好友分组创建成功", "group_id": group_id}

# 删除好友分组 API
@app.post("/friend-group/delete")
async def delete_friend_group(group_id: int = Form(...), user_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 验证分组是否属于该用户
    c.execute('''SELECT * FROM friend_groups WHERE id = ? AND user_id = ?''', (group_id, user_id))
    if not c.fetchone():
        conn.close()
        return {"code": 400, "msg": "无权删除此分组"}
    # 先删除分组关联
    c.execute('''DELETE FROM user_friend_group WHERE group_id = ?''', (group_id,))
    # 再删除分组
    c.execute('''DELETE FROM friend_groups WHERE id = ?''', (group_id,))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "好友分组删除成功"}

# 修改好友分组 API
@app.post("/friend-group/update")
async def update_friend_group(group_id: int = Form(...), user_id: int = Form(...), name: str = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 验证分组是否属于该用户
    c.execute('''SELECT * FROM friend_groups WHERE id = ? AND user_id = ?''', (group_id, user_id))
    if not c.fetchone():
        conn.close()
        return {"code": 400, "msg": "无权修改此分组"}
    # 更新分组名称
    c.execute('''UPDATE friend_groups SET name = ? WHERE id = ?''', (name, group_id))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "好友分组更新成功"}

# 将好友添加到分组 API
@app.post("/friend-group/add-friend")
async def add_friend_to_group(group_id: int = Form(...), friend_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''INSERT OR IGNORE INTO user_friend_group (group_id, friend_id) VALUES (?, ?)''', (group_id, friend_id))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "好友已添加到分组"}

# 从分组中移除好友 API
@app.post("/friend-group/remove-friend")
async def remove_friend_from_group(group_id: int = Form(...), friend_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''DELETE FROM user_friend_group WHERE group_id = ? AND friend_id = ?''', (group_id, friend_id))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "好友已从分组中移除"}

# 获取用户的好友分组 API
@app.get("/friend-groups/{user_id}")
async def get_friend_groups(user_id: int = Path(..., gt=0)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT id, name FROM friend_groups WHERE user_id = ?''', (user_id,))
    groups = []
    for row in c.fetchall():
        group_id, name = row
        # 获取分组中的好友
        c.execute('''SELECT friend_id FROM user_friend_group WHERE group_id = ?''', (group_id,))
        friend_ids = [f[0] for f in c.fetchall()]
        groups.append({"id": group_id, "name": name, "friend_ids": friend_ids})
    conn.close()
    return {"code": 200, "groups": groups}

@app.get("/friends/{user_id}")
async def get_friends(user_id: int):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 获取已接受的好友
    c.execute('''SELECT u.id, u.username, u.avatar FROM users u
                 JOIN friends f ON (u.id = f.user_id1 OR u.id = f.user_id2)
                 WHERE (f.user_id1 = ? OR f.user_id2 = ?) AND f.status = ? AND u.id != ?''', 
              (user_id, user_id, "accepted", user_id))
    friends = []
    for row in c.fetchall():
        friend_id, username, avatar = row
        # 如果好友没有头像，生成一个
        if not avatar:
            try:
                avatar = generate_avatar(username)
                c.execute("UPDATE users SET avatar = ? WHERE id = ?", (avatar, friend_id))
                conn.commit()
            except Exception as e:
                print(f"为好友生成头像失败: {e}")
        friends.append({"id": friend_id, "username": username, "avatar": avatar})
    conn.close()
    return {"code": 200, "friends": friends}

@app.get("/friends/requests/{user_id}")
async def get_friend_requests(user_id: int):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 获取待处理的好友请求
    c.execute('''SELECT u.id, u.username FROM users u
                 JOIN friends f ON u.id = f.user_id1
                 WHERE f.user_id2 = ? AND f.status = ?''', 
              (user_id, "pending"))
    requests = []
    for row in c.fetchall():
        requests.append({"id": row[0], "username": row[1]})
    conn.close()
    return {"code": 200, "requests": requests}

# 个人资料管理 API
@app.get("/profile/{user_id}")
async def get_user_profile(user_id: int):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT id, username, nickname, avatar, bio FROM users WHERE id = ?''', (user_id,))
    user = c.fetchone()
    if not user:
        conn.close()
        return {"code": 404, "msg": "用户不存在"}
    conn.close()
    return {
        "code": 200,
        "user": {
            "id": user[0],
            "username": user[1],
            "nickname": user[2] or user[1],
            "avatar": user[3],
            "bio": user[4]
        }
    }

@app.get("/users")
async def get_users():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT id, username, avatar FROM users''')
    users = []
    for row in c.fetchall():
        user_id, username, avatar = row
        # 如果用户没有头像，生成一个
        if not avatar:
            try:
                avatar = generate_avatar(username)
                c.execute("UPDATE users SET avatar = ? WHERE id = ?", (avatar, user_id))
                conn.commit()
            except Exception as e:
                print(f"为用户生成头像失败: {e}")
        users.append({"id": user_id, "username": username, "avatar": avatar})
    conn.close()
    return {"code": 200, "users": users}

@app.get("/users/search")
async def search_users(keyword: str):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT id, username FROM users WHERE username LIKE ?''', ('%' + keyword + '%',))
    users = []
    for row in c.fetchall():
        users.append({"id": row[0], "username": row[1]})
    conn.close()
    return {"code": 200, "data": users}

@app.post("/profile/update")
async def update_user_profile(user_id: int = Form(...), nickname: str = Form(None), avatar: str = Form(None), bio: str = Form(None)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 构建更新语句
    update_fields = []
    update_values = []
    if nickname is not None:
        update_fields.append("nickname = ?")
        update_values.append(nickname)
    if avatar is not None:
        update_fields.append("avatar = ?")
        update_values.append(avatar)
    if bio is not None:
        update_fields.append("bio = ?")
        update_values.append(bio)
    
    if update_fields:
        update_values.append(user_id)
        c.execute(f"UPDATE users SET {', '.join(update_fields)} WHERE id = ?", update_values)
        conn.commit()
    conn.close()
    return {"code": 200, "msg": "个人资料更新成功"}

# 密码重置 API
@app.post("/password/reset")
async def reset_password_request(username: str = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute("SELECT id FROM users WHERE username = ?", (username,))
    user = c.fetchone()
    if not user:
        conn.close()
        return {"code": 404, "msg": "用户不存在"}
    conn.close()
    # 这里可以添加发送重置邮件或验证码的逻辑
    # 为了简化，我们直接返回成功，实际项目中需要实现发送邮件的功能
    return {"code": 200, "msg": "密码重置链接已发送到您的邮箱"}

@app.post("/password/reset/confirm")
async def reset_password_confirm(username: str = Form(...), new_password: str = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute("SELECT id FROM users WHERE username = ?", (username,))
    user = c.fetchone()
    if not user:
        conn.close()
        return {"code": 404, "msg": "用户不存在"}
    hashed_password = hash_password(new_password)
    c.execute("UPDATE users SET password = ? WHERE id = ?", (hashed_password, user[0]))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "密码重置成功"}

# 消息撤回 API
@app.post("/message/recall")
async def recall_message(message_id: int = Form(...), user_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 验证消息是否存在且发送者是当前用户，同时获取时间戳
    c.execute('''SELECT sender_id, conv_id FROM messages WHERE id = ?''', (message_id,))
    result = c.fetchone()
    if not result:
        conn.close()
        return {"code": 400, "msg": "消息不存在"}
    sender_id, conv_id = result
    if sender_id != user_id:
        conn.close()
        return {"code": 400, "msg": "无权撤回此消息"}
    
    # 更新消息为已撤回
    c.execute('''UPDATE messages SET recalled = 1 WHERE id = ?''', (message_id,))
    conn.commit()
    conn.close()
    
    # 通过WebSocket通知会话中的所有用户消息已撤回
    import json
    recall_data = json.dumps({
        "type": "recall",
        "message_id": message_id,
        "conv_id": conv_id
    })
    
    # 获取会话中的所有用户
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute('''SELECT user_id FROM user_conversation WHERE conv_id = ?''', (conv_id,))
        conv_users = c.fetchall()
        conn.close()
        
        # 发送撤回通知给会话中的所有用户
        for (conv_user_id,) in conv_users:
            if conv_user_id in active_connections:
                for conn_ws in active_connections[conv_user_id]:
                    try:
                        await conn_ws.send_text(recall_data)
                    except Exception as e:
                        print(f"发送撤回通知失败: {e}")
    except Exception as e:
        print(f"发送撤回通知异常: {e}")
    
    return {"code": 200, "msg": "消息已撤回", "message_id": message_id, "conv_id": conv_id}

# 消息搜索 API
@app.get("/messages/search")
async def search_messages(user_id: int, keyword: str, conv_id: int = None):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 获取用户的所有会话
    c.execute('''SELECT conv_id FROM user_conversation WHERE user_id = ?''', (user_id,))
    convs = c.fetchall()
    conv_ids = [conv[0] for conv in convs]
    if conv_id:
        if conv_id not in conv_ids:
            conn.close()
            return {"code": 200, "messages": [], "data": []}
        conv_ids = [conv_id]
    if not conv_ids:
        conn.close()
        return {"code": 200, "messages": [], "data": []}
    # 搜索消息
    placeholders = ','.join(['?'] * len(conv_ids))
    c.execute(f'''SELECT m.id, m.conv_id, m.sender_id, m.content, m.type, m.timestamp, c.name, c.is_group, m.audio_format, m.duration, m.transcript FROM messages m
                 JOIN conversations c ON m.conv_id = c.id
                 WHERE m.conv_id IN ({placeholders}) AND (m.content LIKE ? OR IFNULL(m.transcript, '') LIKE ?)''', 
                 (*conv_ids, '%' + keyword + '%', '%' + keyword + '%'))
    messages = []
    for row in c.fetchall():
        message_id, conv_id, sender_id, content, msg_type, timestamp, conv_name, is_group, audio_format, duration, transcript = row
        messages.append({
            "id": message_id,
            "conv_id": conv_id,
            "sender_id": sender_id,
            "content": content,
            "type": msg_type,
            "timestamp": timestamp,
            "conv_name": conv_name,
            "is_group": is_group,
            "audio_format": audio_format or "",
            "duration": duration or 0,
            "transcript": transcript or ""
        })
    conn.close()
    return {"code": 200, "messages": messages, "data": messages}

# 消息转发 API
@app.post("/message/forward")
async def forward_message(message_id: int = Form(...), user_id: int = Form(...), conv_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 验证消息是否存在
    c.execute('''SELECT content, type, audio_format, duration, transcript FROM messages WHERE id = ?''', (message_id,))
    message = c.fetchone()
    if not message:
        conn.close()
        return {"code": 404, "msg": "消息不存在"}
    content, msg_type, audio_format, duration, transcript = message
    # 验证用户是否有权限访问目标会话
    c.execute('''SELECT * FROM user_conversation WHERE conv_id = ? AND user_id = ?''', (conv_id, user_id))
    if not c.fetchone():
        conn.close()
        return {"code": 400, "msg": "无权访问该会话"}
    # 创建转发消息
    new_message_id = save_message(conv_id, user_id, content, msg_type, audio_format or "", duration or 0, transcript or "")
    conn.close()
    return {"code": 200, "msg": "消息转发成功", "message_id": new_message_id}

# 消息批量删除 API
@app.post("/messages/delete")
async def delete_messages(message_ids: str = Form(...), user_id: int = Form(...)):
    import json
    message_ids_list = json.loads(message_ids)
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 验证消息是否存在且用户有权限删除
    for message_id in message_ids_list:
        c.execute('''SELECT sender_id FROM messages WHERE id = ?''', (message_id,))
        result = c.fetchone()
        if not result or result[0] != user_id:
            conn.close()
            return {"code": 400, "msg": "无权删除此消息"}
    # 批量删除消息
    for message_id in message_ids_list:
        c.execute('''UPDATE messages SET recalled = 1 WHERE id = ?''', (message_id,))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "消息删除成功"}

# 创建私聊会话 API
@app.post("/conversations/private")
async def create_private_conversation(user_id: int = Form(...), friend_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    
    # 获取好友用户名
    c.execute("SELECT username FROM users WHERE id = ?", (friend_id,))
    result = c.fetchone()
    if not result:
        conn.close()
        return {"code": 404, "msg": "用户不存在"}
    friend_username = result[0]
    
    # 检查是否已存在私聊会话
    c.execute('''SELECT c.id, c.name FROM conversations c
                 JOIN user_conversation uc1 ON c.id = uc1.conv_id AND uc1.user_id = ?
                 JOIN user_conversation uc2 ON c.id = uc2.conv_id AND uc2.user_id = ?
                 WHERE c.is_group = 0''', (user_id, friend_id))
    existing = c.fetchone()
    if existing:
        conv_id = existing[0]
        conv_name = existing[1]
        conn.close()
        return {"code": 200, "msg": "会话已存在", "conv_id": conv_id, "conv_name": conv_name}
    
    # 创建新的私聊会话
    c.execute("INSERT INTO conversations (name, is_group) VALUES (?, ?)", (friend_username, 0))
    conv_id = c.lastrowid
    # 添加双方用户到会话
    c.execute("INSERT INTO user_conversation (user_id, conv_id) VALUES (?, ?)", (user_id, conv_id))
    c.execute("INSERT INTO user_conversation (user_id, conv_id) VALUES (?, ?)", (friend_id, conv_id))
    conn.commit()
    conn.close()
    return {"code": 200, "msg": "私聊会话创建成功", "conv_id": conv_id, "conv_name": friend_username}

@app.get("/conversations/{user_id}")
async def get_conversations(user_id: int = Path(..., gt=0)):
    return get_user_conversations(user_id)

# 删除会话 API
@app.post("/conversations/delete")
async def delete_conversation(conv_id: int = Form(...), user_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    
    print(f"接收到删除会话请求，会话ID：{conv_id}，用户ID：{user_id}")
    
    # 验证用户是否有权限删除该会话
    c.execute('''SELECT * FROM user_conversation WHERE conv_id = ? AND user_id = ?''', (conv_id, user_id))
    if not c.fetchone():
        conn.close()
        print(f"用户 {user_id} 无权删除会话 {conv_id}")
        return {"code": 400, "msg": "无权删除此会话"}
    
    # 获取会话类型
    c.execute('''SELECT is_group FROM conversations WHERE id = ?''', (conv_id,))
    result = c.fetchone()
    if not result:
        conn.close()
        print(f"会话 {conv_id} 不存在")
        return {"code": 400, "msg": "会话不存在"}
    is_group = result[0]
    
    # 从user_conversation表中删除用户与会话的关联
    c.execute('''DELETE FROM user_conversation WHERE conv_id = ? AND user_id = ?''', (conv_id, user_id))
    print(f"已从user_conversation表中删除用户 {user_id} 与会话 {conv_id} 的关联")
    
    # 如果是群组会话，检查是否还有其他用户
    if is_group:
        c.execute('''SELECT COUNT(*) FROM user_conversation WHERE conv_id = ?''', (conv_id,))
        count = c.fetchone()[0]
        print(f"群组会话 {conv_id} 剩余用户数：{count}")
        if count == 0:
            # 如果没有其他用户，删除会话
            c.execute('''DELETE FROM conversations WHERE id = ?''', (conv_id,))
            print(f"已删除群组会话 {conv_id}")
    else:
        # 如果是私聊会话，删除会话
        c.execute('''DELETE FROM conversations WHERE id = ?''', (conv_id,))
        print(f"已删除私聊会话 {conv_id}")
    
    conn.commit()
    conn.close()
    print(f"会话 {conv_id} 删除成功")
    return {"code": 200, "msg": "会话已删除"}

@app.get("/messages/{conv_id}")
async def get_messages(conv_id: int = Path(..., gt=0), user_id: int = None):
    return get_conversation_messages(conv_id, user_id)

@app.post("/messages/read")
async def mark_messages_read(conv_id: int = Form(...), user_id: int = Form(...)):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # 获取该会话中所有未读消息的ID
    c.execute('''SELECT m.id FROM messages m
                 JOIN message_status ms ON m.id = ms.message_id
                 WHERE m.conv_id = ? AND ms.user_id = ? AND ms.read = 0''', (conv_id, user_id))
    message_ids = [row[0] for row in c.fetchall()]
    
    # 标记所有未读消息为已读
    if message_ids:
        placeholders = ','.join('?' * len(message_ids))
        c.execute(f'''UPDATE message_status SET read = 1
                      WHERE message_id IN ({placeholders}) AND user_id = ?''', 
                  message_ids + [user_id])
        conn.commit()
    
    conn.close()
    return {"code": 200, "msg": "消息已标记为已读"}

# ---------------- 语音转文字API ----------------
@app.options("/voice-to-text")
async def voice_to_text_options():
    return {"status": "ok"}

class VoiceToTextRequest(BaseModel):
    audio_base64: Optional[str] = ""
    audio_format: Optional[str] = ""
    message_id: Optional[int] = None
    transcript: Optional[str] = ""

# ============================================
# 步骤6：后端语音转文字API - 四层保障机制
# 优先级：前端识别 → 数据库 → Whisper → Google
# ============================================
@app.post("/voice-to-text")
async def voice_to_text(request: VoiceToTextRequest):
    # 保存识别结果到数据库
    def persist_transcript(text: str):
        if not request.message_id or not text:
            return
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        c.execute("UPDATE messages SET transcript = ? WHERE id = ?", (text[:2000], request.message_id))
        conn.commit()
        conn.close()

    def get_ffmpeg_command() -> str:
        try:
            import imageio_ffmpeg
            return imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:
            return "ffmpeg"

    def ensure_ffmpeg_alias() -> None:
        import shutil

        ffmpeg_cmd = get_ffmpeg_command()
        ffmpeg_path = FilePath(ffmpeg_cmd)
        if ffmpeg_path.name.lower() == "ffmpeg.exe":
            ffmpeg_dir = str(ffmpeg_path.parent)
        elif ffmpeg_path.exists():
            local_bin = FilePath(__file__).resolve().parent / ".bin"
            local_bin.mkdir(exist_ok=True)
            local_ffmpeg = local_bin / "ffmpeg.exe"
            if not local_ffmpeg.exists() or local_ffmpeg.stat().st_size != ffmpeg_path.stat().st_size:
                shutil.copy2(ffmpeg_path, local_ffmpeg)
            ffmpeg_dir = str(local_bin)
        else:
            return

        path_parts = os.environ.get("PATH", "").split(os.pathsep)
        if ffmpeg_dir not in path_parts:
            os.environ["PATH"] = ffmpeg_dir + os.pathsep + os.environ.get("PATH", "")

    def recognize_google_flac(flac_file: str, language: str = "zh-CN") -> str:
        import speech_recognition as sr
        from speech_recognition.recognizers.google import ENDPOINT, OutputParser, create_request_builder, obtain_transcription
        from urllib.request import Request

        builder = create_request_builder(endpoint=ENDPOINT, key=None, language=language, filter_level=0)
        url = builder.build_url()
        with open(flac_file, "rb") as f:
            flac_data = f.read()
        request = Request(url, data=flac_data, headers={"Content-Type": "audio/x-flac; rate=16000"})
        response_text = obtain_transcription(request, timeout=20)
        return OutputParser(show_all=False, with_confidence=False).parse(response_text)

    try:
        import base64
        import os
        import subprocess
        import tempfile

        # ============================================
        # 优先级1：前端已识别的结果
        # ============================================
        if request.transcript and request.transcript.strip():
            text = sanitize_input(request.transcript)[:2000]
            persist_transcript(text)
            return {"code": 200, "text": text, "source": "client"}
            # 【讲解】前端已有识别结果，直接返回

        # ============================================
        # 优先级2：检查数据库是否已有保存
        # ============================================
        if request.message_id:
            conn = sqlite3.connect(DB_PATH)
            c = conn.cursor()
            c.execute("SELECT transcript FROM messages WHERE id = ?", (request.message_id,))
            row = c.fetchone()
            conn.close()
            if row and row[0]:
                return {"code": 200, "text": row[0], "source": "saved"}
                # 【讲解】数据库中已保存识别结果，直接返回
        
        # 检查是否有音频数据
        if not request.audio_base64:
            return {"code": 400, "msg": "没有可转换的语音数据"}

        # 解码Base64音频数据
        audio_data = base64.b64decode(request.audio_base64, validate=True)
        suffix_map = {
            "audio/webm": ".webm",
            "audio/webm;codecs=opus": ".webm",
            "audio/mp4": ".m4a",
            "audio/mp4;codecs=aac": ".m4a",
            "audio/ogg": ".ogg",
            "audio/ogg;codecs=opus": ".ogg",
            "audio/wav": ".wav",
            "audio/mpeg": ".mp3",
        }
        suffix = suffix_map.get((request.audio_format or "").lower(), ".webm")
        
        # 创建临时文件保存音频
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
            f.write(audio_data)
            input_file = f.name
        
        output_file = input_file + '.wav'
        try:
            # ============================================
            # 优先级3：OpenAI Whisper 离线识别（首选）
            # ============================================
            try:
                import whisper
                os.makedirs(WHISPER_CACHE, exist_ok=True)
                ensure_ffmpeg_alias()
                model = whisper.load_model(WHISPER_MODEL, download_root=WHISPER_CACHE)
                result = model.transcribe(input_file, language="zh")
                text = result["text"].strip()
                persist_transcript(text)
                return {"code": 200, "text": text, "source": "whisper"}
                # 【讲解】Whisper 是 OpenAI 开源模型，离线识别，保护隐私
            except ImportError:
                logger.info("未安装 whisper，尝试使用 speech_recognition")
            except Exception as e:
                logger.warning(f"whisper 语音识别失败: {e}")

            # ============================================
            # 优先级4：Google 在线识别（兜底）
            # ============================================
            flac_file = input_file + '.flac'
            try:
                ffmpeg_cmd = get_ffmpeg_command()
                subprocess.run([
                    ffmpeg_cmd, '-y', '-i', input_file, '-acodec', 'flac', '-ar', '16000', '-ac', '1', flac_file
                ], check=True, capture_output=True, timeout=30)
                # 【讲解】先用 FFmpeg 转换成 Google 支持的 FLAC 格式
            except FileNotFoundError:
                return {"code": 503, "msg": "后端缺少音频转换工具，请安装 imageio-ffmpeg 或 ffmpeg"}
            except Exception as e:
                logger.warning(f"音频转换失败: {e}")
                return {"code": 500, "msg": "音频处理失败"}

            try:
                import speech_recognition as sr
                text = recognize_google_flac(flac_file, language='zh-CN')
                text = text.strip()
                persist_transcript(text)
                return {"code": 200, "text": text, "source": "speech_recognition"}
                # 【讲解】Google Speech Recognition 在线识别
            except ImportError:
                return {"code": 503, "msg": "这条语音没有录音时保存的文字，后端也未安装语音识别库"}
            except sr.UnknownValueError:
                return {"code": 422, "msg": "没有识别到清晰语音，请换一段语音再试"}
            except sr.RequestError as e:
                logger.warning(f"在线语音识别服务请求失败: {e}")
                return {"code": 503, "msg": "在线语音识别服务暂不可用，请稍后重试"}
            except Exception as e:
                logger.warning(f"speech_recognition 语音识别失败: {e}")
                return {"code": 500, "msg": "语音识别失败"}
        finally:
            # 清理临时文件
            if os.path.exists(input_file):
                os.remove(input_file)
            if os.path.exists(output_file):
                os.remove(output_file)
            if os.path.exists(input_file + '.flac'):
                os.remove(input_file + '.flac')
    except Exception as e:
        print(f"语音转文字错误: {e}")
        return {"code": 500, "msg": "语音转文字失败"}

# ---------------- WebSocket消息转发 ----------------
@app.websocket("/ws/{user_id}")
async def websocket_endpoint(websocket: WebSocket, user_id: int, token: str = Query(...)):
    try:
        payload = verify_token(token)
    except Exception:
        await websocket.close(code=4001)
        return
    
    await websocket.accept()
    
    # 如果该用户还没有连接列表，创建一个
    if user_id not in active_connections:
        active_connections[user_id] = []
    
    # 将新连接添加到用户的连接列表中
    active_connections[user_id].append(websocket)
    print(f"用户{user_id}上线，当前在线：{list(active_connections.keys())}")
    print(f"用户{user_id}当前连接数：{len(active_connections[user_id])}")
    
    try:
        while True:
            data = await websocket.receive_text()
            import json
            msg = json.loads(data)
            
            # 处理WebRTC信令消息
            # ============================================
            # 步骤12：后端转发WebRTC信令
            # WebRTC需要信令通道传递会话描述和网络候选信息
            # 真正的音视频数据不走服务器，而是P2P直连
            # ============================================
            if msg.get("type") in ['call-offer', 'call-answer', 'ice-candidate', 'call-end', 'call-reject']:
                # 【讲解】这些是WebRTC的信令类型：
                # - call-offer: 通话邀请
                # - call-answer: 通话应答  
                # - ice-candidate: 网络候选信息（用于 NAT 穿透）
                # - call-end: 通话结束
                # - call-reject: 拒绝通话
                
                conv_id = msg.get("conv_id")
                if not conv_id:
                    continue
                
                # 检查是否是群组会话
                is_group = False
                try:
                    conn = sqlite3.connect(DB_PATH)
                    c = conn.cursor()
                    c.execute("SELECT is_group FROM conversations WHERE id = ?", (conv_id,))
                    result = c.fetchone()
                    if result:
                        is_group = result[0]
                    conn.close()
                except Exception as e:
                    print(f"查询会话类型失败：{e}")
                    continue
                
                # 【讲解】群组通话需要转发给所有成员，私聊只转发给一个人
                if is_group:
                    # 群组通话：转发给群组中的所有其他用户
                    conn = sqlite3.connect(DB_PATH)
                    c = conn.cursor()
                    c.execute('''SELECT user_id FROM user_conversation
                                 WHERE conv_id = ? AND user_id != ?''', (conv_id, user_id))
                    group_users = c.fetchall()
                    conn.close()
                    # 【讲解】查询除了发送者之外的所有群组成员
                    
                    # 遍历所有成员，发送信令
                    for (group_user_id,) in group_users:
                        if group_user_id in active_connections:
                            # 向用户的所有连接发送WebRTC信令
                            for conn in active_connections[group_user_id]:
                                try:
                                    await conn.send_text(data)
                                    print(f"WebRTC信令转发给用户{group_user_id}成功")
                                except Exception as e:
                                    print(f"WebRTC信令转发失败：{e}")
                else:
                    # 私聊通话：转发给对方用户
                    other_user_id = get_conv_other_user(conv_id, user_id)
                    # 【讲解】get_conv_other_user是工具函数，根据会话ID找到对方用户ID
                    
                    print(f"=== WebRTC信令处理 ===")
                    print(f"消息类型: {msg.get('type')}")
                    print(f"会话ID: {conv_id}")
                    print(f"当前用户ID: {user_id}")
                    print(f"对方用户ID: {other_user_id}")
                    print(f"活跃连接: {list(active_connections.keys())}")
                    
                    # 【讲解】转发信令给目标用户
                    if other_user_id and other_user_id in active_connections:
                        # 向用户的所有连接发送WebRTC信令
                        for conn in active_connections[other_user_id]:
                            try:
                                await conn.send_text(data)
                                print(f"WebRTC信令转发给用户{other_user_id}成功")
                            except Exception as e:
                                print(f"WebRTC信令转发失败：{e}")
                    else:
                        print(f"对方用户{other_user_id}不在活跃连接中")
                continue
            
            # 处理AI助手消息（conv_id === 999）
            if msg.get("conv_id") == 999:
                content = msg.get("content")
                if content:
                    # 调用AI接口获取回复
                    ai_response = await call_ai_api(content)
                    
                    # 构建AI回复消息
                    ai_message = json.dumps({
                        "id": f"ai_{int(time.time() * 1000)}",
                        "sender_id": 999,  # AI的ID
                        "content": ai_response,
                        "type": "text",
                        "conv_id": 999,
                        "read": 1
                    })
                    
                    # 将AI回复发送给当前用户的所有连接
                    if user_id in active_connections:
                        for conn in active_connections[user_id]:
                            try:
                                await conn.send_text(ai_message)
                                print(f"AI回复发送给用户{user_id}成功")
                            except Exception as e:
                                print(f"AI回复发送失败：{e}")
                continue
            
            # 处理普通消息
            conv_id = msg.get("conv_id")
            content = msg.get("content")
            msg_type = msg.get("type", "text")

            if not conv_id or not content:
                continue

            # 语音消息携带音频格式和时长
            audio_format = msg.get("format", "")
            duration = msg.get("duration", 0)
            transcript = msg.get("transcript", "")
            # 获取前端发送的时间戳
            send_time = msg.get("send_time", "")
            message_id = save_message(conv_id, user_id, content, msg_type, audio_format, duration, transcript)
            
            # 检查会话是否存在
            if message_id == -1:
                print(f"会话 {conv_id} 不存在，尝试重新创建私聊会话")
                # 尝试重新创建私聊会话
                try:
                    conn = sqlite3.connect(DB_PATH)
                    c = conn.cursor()
                    # 从历史消息中获取对方用户ID
                    c.execute('''SELECT DISTINCT sender_id FROM messages 
                                 WHERE conv_id = ? AND sender_id != ?''', (conv_id, user_id))
                    result = c.fetchone()
                    other_user_id = result[0] if result else None
                    
                    if other_user_id:
                        # 获取对方用户名
                        c.execute("SELECT username FROM users WHERE id = ?", (other_user_id,))
                        username_result = c.fetchone()
                        other_username = username_result[0] if username_result else ""
                        
                        # 创建新的私聊会话
                        c.execute("INSERT INTO conversations (name, is_group) VALUES (?, ?)", (other_username, 0))
                        new_conv_id = c.lastrowid
                        # 添加双方用户到会话
                        c.execute("INSERT INTO user_conversation (user_id, conv_id) VALUES (?, ?)", (user_id, new_conv_id))
                        c.execute("INSERT INTO user_conversation (user_id, conv_id) VALUES (?, ?)", (other_user_id, new_conv_id))
                        conn.commit()
                        conn.close()
                        # 重新保存消息
                        message_id = save_message(new_conv_id, user_id, content, msg_type, audio_format, duration, transcript)
                        conv_id = new_conv_id
                        print(f"已重新创建私聊会话 {conv_id}，对方用户：{other_username}")
                    else:
                        conn.close()
                        print(f"无法找到对方用户，无法重新创建会话")
                        continue
                except Exception as e:
                    print(f"重新创建会话失败：{e}")
                    continue
            
            # 检查是否是群组会话
            is_group = False
            try:
                conn = sqlite3.connect(DB_PATH)
                c = conn.cursor()
                c.execute("SELECT is_group FROM conversations WHERE id = ?", (conv_id,))
                result = c.fetchone()
                if result:
                    is_group = result[0]
                conn.close()
            except Exception as e:
                print(f"查询会话类型失败：{e}")
                continue
            
            # 构建消息数据
            message_data = json.dumps({
                "id": message_id,
                "sender_id": user_id,
                "content": content,
                "type": msg_type,
                "conv_id": conv_id,
                "read": 1,  # 发送者自己的消息默认为已读
                "audio_format": audio_format,
                "duration": duration,
                "transcript": transcript,
                "send_time": send_time
            })
            
            # 将消息发送回发送者自己的所有连接
            if user_id in active_connections:
                for conn in active_connections[user_id]:
                    try:
                        await conn.send_text(message_data)
                        print(f"消息发送回发送者{user_id}成功")
                    except Exception as e:
                        print(f"消息发送回发送者失败：{e}")
            
            if is_group:
                # 群组消息：发送给群组中的所有其他用户
                conn = sqlite3.connect(DB_PATH)
                c = conn.cursor()
                c.execute('''SELECT user_id FROM user_conversation
                             WHERE conv_id = ? AND user_id != ?''', (conv_id, user_id))
                group_users = c.fetchall()
                conn.close()
                
                for (group_user_id,) in group_users:
                    if group_user_id in active_connections:
                        # 构建其他用户的消息数据（未读）
                        other_user_message_data = json.dumps({
                            "id": message_id,
                            "sender_id": user_id,
                            "content": content,
                            "type": msg_type,
                            "conv_id": conv_id,
                            "read": 0,
                            "audio_format": audio_format,
                            "duration": duration,
                            "transcript": transcript,
                            "send_time": send_time
                        })
                        # 向用户的所有连接发送消息
                        for conn in active_connections[group_user_id]:
                            try:
                                await conn.send_text(other_user_message_data)
                                print(f"群组消息转发给用户{group_user_id}成功")
                            except Exception as e:
                                print(f"群组消息转发失败：{e}")
            else:
                # 私聊消息：发送给对方用户
                other_user_id = get_conv_other_user(conv_id, user_id)
                if other_user_id and other_user_id in active_connections:
                    # 构建对方用户的消息数据（未读）
                    other_user_message_data = json.dumps({
                            "id": message_id,
                            "sender_id": user_id,
                            "content": content,
                            "type": msg_type,
                            "conv_id": conv_id,
                            "read": 0,
                            "audio_format": audio_format,
                            "duration": duration,
                            "transcript": transcript,
                            "send_time": send_time
                        })
                    # 向用户的所有连接发送消息
                    for conn in active_connections[other_user_id]:
                        try:
                            await conn.send_text(other_user_message_data)
                            print(f"消息转发给用户{other_user_id}成功")
                        except Exception as e:
                            print(f"消息转发失败：{e}")
    
    except WebSocketDisconnect:
        if user_id in active_connections:
            # 从用户的连接列表中删除该连接
            active_connections[user_id].remove(websocket)
            # 如果用户没有连接了，从活跃连接中删除该用户
            if len(active_connections[user_id]) == 0:
                del active_connections[user_id]
                print(f"用户{user_id}下线")
            else:
                print(f"用户{user_id}的一个连接已关闭，当前连接数：{len(active_connections[user_id])}")
    except Exception as e:
        print(f"WS错误：{e}")
        if user_id in active_connections:
            # 从用户的连接列表中删除该连接
            try:
                active_connections[user_id].remove(websocket)
                # 如果用户没有连接了，从活跃连接中删除该用户
                if len(active_connections[user_id]) == 0:
                    del active_connections[user_id]
            except:
                pass

# ---------------- 消息已读回执API ----------------
@app.post("/messages/{message_id}/read")
async def mark_message_as_read(message_id: int, user_id: int = Form(...)):
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        # 检查消息是否存在
        c.execute("SELECT id FROM messages WHERE id = ?", (message_id,))
        if not c.fetchone():
            conn.close()
            raise HTTPException(status_code=404, detail="消息不存在")
        
        # 标记消息为已读
        c.execute('''INSERT OR REPLACE INTO message_status (message_id, user_id, read)
                     VALUES (?, ?, 1)''', (message_id, user_id))
        
        conn.commit()
        conn.close()
        
        logger.info(f"消息 {message_id} 已被用户 {user_id} 标记为已读")
        
        return {"code": 200, "msg": "已标记为已读"}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"标记消息已读失败: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="操作失败")

@app.post("/conversations/{conv_id}/read_all")
async def mark_all_messages_as_read(conv_id: int, user_id: int = Form(...)):
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        # 获取该会话中所有未读消息
        c.execute('''SELECT id FROM messages 
                     WHERE conv_id = ? AND sender_id != ? AND id NOT IN 
                     (SELECT message_id FROM message_status WHERE user_id = ? AND read = 1)''',
                  (conv_id, user_id, user_id))
        
        unread_messages = c.fetchall()
        
        # 批量标记为已读
        for (msg_id,) in unread_messages:
            c.execute('''INSERT OR REPLACE INTO message_status (message_id, user_id, read)
                         VALUES (?, ?, 1)''', (msg_id, user_id))
        
        conn.commit()
        conn.close()
        
        logger.info(f"会话 {conv_id} 的所有消息已被用户 {user_id} 标记为已读")
        
        return {"code": 200, "msg": "已全部标记为已读", "count": len(unread_messages)}
    except Exception as e:
        logger.error(f"批量标记已读失败: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="操作失败")

@app.get("/conversations/{conv_id}/unread_count")
async def get_unread_count(conv_id: int, user_id: int):
    try:
        conn = sqlite3.connect(DB_PATH)
        c = conn.cursor()
        
        # 统计未读消息数量
        c.execute('''SELECT COUNT(*) FROM messages 
                     WHERE conv_id = ? AND sender_id != ? AND id NOT IN 
                     (SELECT message_id FROM message_status WHERE user_id = ? AND read = 1)''',
                  (conv_id, user_id, user_id))
        
        count = c.fetchone()[0]
        conn.close()
        
        return {"code": 200, "unread_count": count}
    except Exception as e:
        logger.error(f"获取未读数量失败: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="操作失败")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8002)
