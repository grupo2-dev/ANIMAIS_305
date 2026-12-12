import pyodbc

print("Testando conexao...")
try:
    conn = pyodbc.connect(
        "DRIVER={ODBC Driver 17 for SQL Server};"
        "SERVER=.\\SQLEXPRESS;"
        "DATABASE=ANIMAIS_305;"
        "Trusted_Connection=yes;"
        "TrustServerCertificate=yes;"
    )
    print("✅ CONECTOU COM SUCESSO!")
    conn.close()
except Exception as e:
    print("❌ ERRO:")
    print(e)