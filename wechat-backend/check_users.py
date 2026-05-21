import sqlite3

conn = sqlite3.connect('wechat.db')
c = conn.cursor()

# 检查用户表结构
print("用户表结构:")
c.execute("PRAGMA table_info(users);")
for row in c.fetchall():
    print(row)

# 检查用户数据
print("\n用户数据:")
c.execute("SELECT id, username FROM users;")
users = c.fetchall()
for user in users:
    print(user)

print(f"\n总用户数: {len(users)}")

conn.close()
