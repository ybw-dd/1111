import sqlite3

def clear_all_users():
    conn = sqlite3.connect('wechat.db')
    c = conn.cursor()
    
    # 获取清理前的数据统计
    c.execute("SELECT COUNT(*) FROM users")
    user_count = c.fetchone()[0]
    print(f"清理前用户数量: {user_count}")
    
    c.execute("SELECT COUNT(*) FROM conversations")
    conv_count = c.fetchone()[0]
    print(f"清理前会话数量: {conv_count}")
    
    c.execute("SELECT COUNT(*) FROM messages")
    msg_count = c.fetchone()[0]
    print(f"清理前消息数量: {msg_count}")
    
    # 清空相关表（按外键依赖顺序）
    tables_to_clear = [
        'message_status',
        'user_conversation',
        'messages',
        'conversations',
        'friend_requests',
        'users'
    ]
    
    for table in tables_to_clear:
        try:
            c.execute(f"DELETE FROM {table}")
            print(f"已清空表: {table}")
        except sqlite3.OperationalError as e:
            print(f"跳过不存在的表: {table}")
    
    # 重置自增ID
    c.execute("DELETE FROM sqlite_sequence")
    
    conn.commit()
    conn.close()
    
    print("\n=== 清理完成 ===")
    print("所有用户数据已清空")

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1 and sys.argv[1] == '--force':
        clear_all_users()
    else:
        confirm = input("确定要清空所有用户数据吗？此操作不可撤销！(yes/no): ")
        if confirm.lower() == 'yes':
            clear_all_users()
        else:
            print("操作已取消")