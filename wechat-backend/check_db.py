import sqlite3

# 连接到数据库
conn = sqlite3.connect('wechat.db')
c = conn.cursor()

# 查看所有表
print("数据库中的所有表:")
c.execute("SELECT name FROM sqlite_master WHERE type='table';")
tables = c.fetchall()
for table in tables:
    print(table[0])

# 查看 users 表结构
print("\nusers 表结构:")
c.execute("PRAGMA table_info(users)")
for row in c.fetchall():
    print(row)

# 查看 users 表中的数据
print("\nusers 表中的数据:")
c.execute("SELECT * FROM users")
for row in c.fetchall():
    print(row)

# 查看 friends 表结构
print("\nfriends 表结构:")
c.execute("PRAGMA table_info(friends)")
for row in c.fetchall():
    print(row)

# 查看 friends 表中的数据
print("\nfriends 表中的数据:")
c.execute("SELECT * FROM friends")
for row in c.fetchall():
    print(row)

# 查看 user_conversation 表结构
print("\nuser_conversation 表结构:")
c.execute("PRAGMA table_info(user_conversation)")
for row in c.fetchall():
    print(row)

# 查看 conversations 表结构
print("\nconversations 表结构:")
c.execute("PRAGMA table_info(conversations)")
for row in c.fetchall():
    print(row)

# 关闭连接
conn.close()