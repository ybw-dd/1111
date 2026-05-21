帮我写出timport requests

# 测试搜索API
try:
    response = requests.get('http://localhost:8001/users/search', params={'username': 'yang'})
    print(f"状态码: {response.status_code}")
    print(f"响应内容: {response.text}")
except Exception as e:
    print(f"错误: {e}")
