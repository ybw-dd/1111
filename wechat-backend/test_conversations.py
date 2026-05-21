import sqlite3
from typing import List, Dict

def get_user_conversations(user_id: int) -> List[Dict]:
    conn = sqlite3.connect("wechat.db")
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
            else:
                last_message_content = content[:20] + "..." if len(content) > 20 else content
            last_message_time = timestamp
        
        if is_group:
            # 群组会话，直接使用群组名称
            convs.append({"id": conv_id, "name": name, "is_group": True, "last_message": last_message_content, "last_message_time": last_message_time, "unread_count": unread_count})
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

# 测试用户11的会话列表
print("测试用户11的会话列表：")
print(get_user_conversations(11))

# 测试用户12的会话列表
print("\n测试用户12的会话列表：")
print(get_user_conversations(12))