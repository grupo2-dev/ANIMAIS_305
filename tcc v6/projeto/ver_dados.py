import pyodbc

# 1. Conecta no banco
conn = pyodbc.connect(
    "DRIVER={ODBC Driver 17 for SQL Server};"
    "SERVER=.\\SQLEXPRESS;"
    "DATABASE=ANIMAIS_305;"
    "Trusted_Connection=yes;"
    "TrustServerCertificate=yes;"
)
cursor = conn.cursor()

print("\n🔄 Buscando dados da tabela ANIMAL...")

# 2. O SELECT (note que coloquei o 'dbo.' porque vi na sua imagem)
cursor.execute("SELECT * FROM dbo.ANIMAL")

# 3. Pega os nomes das colunas (Nome, Idade, etc) para ficar organizado
colunas = [coluna[0] for coluna in cursor.description]

# 4. Pega as linhas (os dados em si)
linhas = cursor.fetchall()

# 5. Mostra na tela
print("=" * 60)
if len(linhas) == 0:
    print("⚠️ O SELECT funcionou, MAS a tabela está VAZIA (0 registros).")
    print("👉 Você precisa inserir dados nela (pelo SSMS ou por código).")
else:
    print(f"✅ SUCESSO! Encontrei {len(linhas)} animal(is) no banco:\n")
    
    # Imprime o cabeçalho (nome das colunas)
    print(" | ".join(colunas))
    print("-" * 60)
    
    # Imprime cada linha de dados
    for linha in linhas:
        # Converte os dados para texto para poder juntar com o ' | '
        dados_formatados = [str(dado) for dado in linha]
        print(" | ".join(dados_formatados))
print("=" * 60 + "\n")

conn.close()