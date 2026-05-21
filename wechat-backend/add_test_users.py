import sqlite3

def add_test_users():
    conn = sqlite3.connect('wechat.db')
    c = conn.cursor()
    
    test_users = [
        ('张三', '123456'),
        ('李四', '123456'),
        ('王五', '123456'),
        ('赵六', '123456'),
        ('钱七', '123456'),
    ]
    
    print("添加测试用户...")
    for username, password in test_users:
        c.execute("SELECT id FROM users WHERE username = ?", (username,))
        if not c.fetchone():
            c.execute("INSERT INTO users (username, password) VALUES (?, ?)", (username, password))
            print(f"✓ 已添加用户: {username}")
        else:
            print(f"✗ 用户已存在: {username}")
    
    conn.commit()
    
    # 显示所有用户
    c.execute("SELECT id, username FROM users ORDER BY id")
    users = c.fetchall()
    print(f"\n当前用户列表 (共{len(users)}个):")
    for user_id, username in users:
        print(f"  {user_id}. {username}")
    
    conn.close()
    print("\n测试用户添加完成！")

if __name__ == "__main__":
    add_test_users()