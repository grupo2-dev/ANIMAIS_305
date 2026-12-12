import base64
import json
import os
import re
import unicodedata
import uuid
from datetime import date, datetime, timedelta
from flask import Flask, jsonify, render_template, request, redirect, url_for, session, flash
import pyodbc
from werkzeug.security import generate_password_hash, check_password_hash

app = Flask(__name__)
app.config['SEND_FILE_MAX_AGE_DEFAULT'] = 0
app.config['MAX_CONTENT_LENGTH'] = 24 * 1024 * 1024
app.secret_key = 'chave_super_secreta_do_tcc' # OBRIGATÓRIO para o login funcionar

MENSAGENS_CONTATO = (
    'O animal foi encontrado ferido',
    'O animal está bem, sob meus cuidados',
    'Encontrei um animal parecido, vou mandar foto',
    'Onde exatamente o animal foi encontrado?',
    'Podemos marcar um ponto de encontro?',
    'Estou indo até o local agora',
    'Preciso de ajuda urgente',
    'Vou levar o animal ao veterinário'
)

@app.after_request
def evitar_cache(resposta):
    resposta.headers['Cache-Control'] = 'no-store, no-cache, must-revalidate, max-age=0'
    resposta.headers['Pragma'] = 'no-cache'
    resposta.headers['Expires'] = '0'
    return resposta

@app.errorhandler(413)
def requisicao_grande_demais(_erro):
    return jsonify({"erro": "O tamanho total dos dados enviados excede o limite permitido."}), 413

def conectar_banco():
    return pyodbc.connect(
        "DRIVER={ODBC Driver 17 for SQL Server};"
        "SERVER=.\\SQLEXPRESS;"
        "DATABASE=ANIMAIS_305;"
        "Trusted_Connection=yes;"
        "TrustServerCertificate=yes;"
    )

def normalizar_texto(valor):
    return ''.join(
        caractere for caractere in unicodedata.normalize('NFKD', valor.casefold())
        if not unicodedata.combining(caractere)
    )

def texto_detalhe(detalhes, campo, limite):
    valor = detalhes.get(campo)
    if valor is None: return None
    if not isinstance(valor, str): raise ValueError(f"O campo '{campo}' é inválido.")
    valor = valor.strip()
    if len(valor) > limite: raise ValueError(f"O campo '{campo}' excede o limite de {limite} caracteres.")
    return valor or None

def opcao_detalhe(detalhes, campo, opcoes):
    valor = texto_detalhe(detalhes, campo, 100)
    if valor is None: return None
    chave = normalizar_texto(valor)
    if chave not in opcoes: raise ValueError(f"A opção selecionada para '{campo}' é inválida.")
    return opcoes[chave]

def resposta_sim_nao(detalhes, campo):
    valor = texto_detalhe(detalhes, campo, 10)
    if valor is None: return False
    resposta = normalizar_texto(valor)
    if resposta not in ('sim', 'nao'): raise ValueError(f"A resposta para '{campo}' é inválida.")
    return resposta == 'sim'

def serializar_data(valor):
    return valor.isoformat() if hasattr(valor, 'isoformat') else (str(valor) if valor is not None else None)

def salvar_fotos(fotos):
    if not isinstance(fotos, list) or len(fotos) > 5:
        raise ValueError("Envie no máximo cinco fotos.")

    pasta = os.path.join(app.root_path, 'static', 'uploads')
    os.makedirs(pasta, exist_ok=True)
    salvas = []
    caminhos = []
    tipos = {'jpeg': 'jpg', 'png': 'png', 'webp': 'webp'}
    try:
        for foto in fotos:
            if not isinstance(foto, str):
                raise ValueError("Uma das fotos está em formato inválido.")
            correspondencia = re.fullmatch(r'data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/]+=*)', foto)
            if not correspondencia:
                raise ValueError("As fotos devem estar em JPEG, PNG ou WEBP.")
            conteudo = base64.b64decode(correspondencia.group(2), validate=True)
            if not conteudo or len(conteudo) > 3 * 1024 * 1024:
                raise ValueError("Cada foto deve ter até 3 MB.")
            formato = correspondencia.group(1)
            imagem_valida = (
                conteudo.startswith(b'\xff\xd8\xff') if formato == 'jpeg' else
                conteudo.startswith(b'\x89PNG\r\n\x1a\n') if formato == 'png' else
                len(conteudo) >= 12 and conteudo[:4] == b'RIFF' and conteudo[8:12] == b'WEBP'
            )
            if not imagem_valida:
                raise ValueError("Uma das fotos não corresponde ao formato informado.")
            nome = uuid.uuid4().hex + '.' + tipos[formato]
            caminho = os.path.join(pasta, nome)
            with open(caminho, 'wb') as arquivo:
                arquivo.write(conteudo)
            caminhos.append(caminho)
            salvas.append(url_for('static', filename='uploads/' + nome))
    except Exception:
        for caminho in caminhos:
            if os.path.isfile(caminho):
                os.remove(caminho)
        raise
    return salvas, caminhos

def remover_foto_temporaria(caminho):
    if caminho and os.path.isfile(caminho):
        try:
            os.remove(caminho)
        except OSError as erro:
            print("Não foi possível remover a foto temporária:", erro)

def validar_historico_legado(historico):
    if not isinstance(historico, list) or len(historico) > 200:
        raise ValueError("O histórico antigo está em formato inválido.")

    eventos = {
        'anuncio': 'anuncio',
        'desaparecimento': 'desaparecimento',
        'resgate': 'resgate',
        'recuperado': 'reencontro',
        'entrega': 'reencontro',
        'adocao': 'busca_encerrada',
        'match': 'match',
        'atualizacao': 'atualizacao',
        'status': 'atualizacao',
        'encontro': 'outro',
        'outro': 'outro'
    }
    resultado = []
    for item in historico:
        if not isinstance(item, dict):
            raise ValueError("Um evento antigo do histórico está inválido.")
        tipo = item.get('tipo', 'outro')
        titulo = item.get('titulo', '')
        mensagem = item.get('mensagem', '')
        if not isinstance(tipo, str) or not isinstance(titulo, str) or not isinstance(mensagem, str):
            raise ValueError("O título ou a mensagem de um evento antigo está inválido.")
        descricao = (titulo.strip() + ': ' if titulo.strip() else '') + mensagem.strip()
        if len(descricao) > 1000:
            raise ValueError("Uma mensagem do histórico antigo excede o limite permitido.")
        ocorreu_em = None
        criada_em = item.get('criadaEm')
        if criada_em:
            if not isinstance(criada_em, str):
                raise ValueError("A data de um evento antigo está inválida.")
            try:
                ocorreu_em = datetime.fromisoformat(criada_em.replace('Z', '+00:00')).replace(tzinfo=None)
            except ValueError as erro:
                raise ValueError("A data de um evento antigo está inválida.") from erro
        resultado.append((eventos.get(tipo, 'outro'), descricao or 'Evento migrado do navegador.', ocorreu_em))
    return resultado

def inserir_historico(cursor, animal_id, eventos, usuario_id, evitar_duplicados=False):
    for evento, descricao, ocorreu_em in eventos:
        if evitar_duplicados:
            cursor.execute(
                "SELECT 1 FROM dbo.HISTORICO_ANIMAL WHERE animal_id = ? AND evento = ? AND descricao = ?",
                (animal_id, evento, descricao)
            )
            if cursor.fetchone():
                continue
        if ocorreu_em is None:
            cursor.execute(
                "INSERT INTO dbo.HISTORICO_ANIMAL (animal_id, evento, descricao, realizado_por) VALUES (?, ?, ?, ?)",
                (animal_id, evento, descricao, usuario_id)
            )
        else:
            cursor.execute(
                "INSERT INTO dbo.HISTORICO_ANIMAL (animal_id, evento, descricao, realizado_por, ocorrido_em) VALUES (?, ?, ?, ?, ?)",
                (animal_id, evento, descricao, usuario_id, ocorreu_em)
            )

def buscar_animais(cursor, animal_id=None, publico=False):
    filtro = "AND a.id = ?" if animal_id is not None else ""
    filtro_publico = "AND ad.id IS NOT NULL AND ad.status = 'ativo'" if publico else ""
    parametros = (animal_id,) if animal_id is not None else ()
    cursor.execute("""
        SELECT a.id, a.nome, a.especie, a.raca, a.porte, a.cor_principal,
               a.cor_secundaria, a.cor_olhos, a.tipo_pelagem, a.formato_orelha,
               a.tamanho_rabo, a.possui_marcas, a.descricao_marcas, a.parte_marca,
               a.possui_cicatriz, a.descricao_cicatriz, a.local_cicatriz,
               a.castrado, a.descricao, a.criado_por, a.criado_em,
               ad.id AS anuncio_id, ad.tipo AS origem_anuncio,
               ad.status AS status_anuncio, ad.usuario_id AS anuncio_usuario_id,
               ad.descricao AS descricao_anuncio,
               COALESCE(d.endereco, r.endereco) AS localizacao,
               COALESCE(d.cidade, r.cidade) AS cidade,
               COALESCE(d.estado, r.estado) AS estado,
               COALESCE(d.data_desaparecimento, r.data_resgate) AS data_evento,
               d.status AS status_desaparecimento, r.status AS status_resgate,
               COALESCE(d.observacoes, r.observacoes) AS detalhes_json
        FROM dbo.ANIMAL a
        OUTER APPLY (
            SELECT TOP 1 anuncio.*
            FROM dbo.ANUNCIO anuncio
            WHERE anuncio.animal_id = a.id AND anuncio.status <> 'cancelado'
            ORDER BY anuncio.id DESC
        ) ad
        LEFT JOIN dbo.DESAPARECIMENTO d ON d.id = ad.desaparecimento_id
        LEFT JOIN dbo.RESGATE r ON r.id = ad.resgate_id
        WHERE a.excluido = 0 """ + filtro_publico + " " + filtro + """
        ORDER BY a.criado_em DESC, a.id DESC
    """, parametros)
    colunas = [coluna[0] for coluna in cursor.description]
    linhas = [dict(zip(colunas, linha)) for linha in cursor.fetchall()]
    if not linhas:
        return []

    ids = [linha['id'] for linha in linhas]
    placeholders = ','.join('?' for _ in ids)
    cursor.execute(
        "SELECT animal_id, url FROM dbo.FOTO_ANIMAL WHERE animal_id IN (" + placeholders + ") ORDER BY principal DESC, id",
        ids
    )
    fotos = {}
    for animal, url in cursor.fetchall():
        fotos.setdefault(animal, []).append(url)

    cursor.execute(
        "SELECT animal_id, evento, descricao, ocorrido_em FROM dbo.HISTORICO_ANIMAL WHERE animal_id IN (" + placeholders + ") ORDER BY ocorrido_em, id",
        ids
    )
    historicos = {}
    titulos_evento = {
        'anuncio': 'Anúncio criado',
        'cadastro': 'Animal cadastrado',
        'desaparecimento': 'Desaparecimento registrado',
        'resgate': 'Resgate registrado',
        'reencontro': 'Animal recuperado',
        'busca_encerrada': 'Caso encerrado',
        'match': 'Match encontrado',
        'atualizacao': 'Animal atualizado',
        'encaminhado_ong': 'Encaminhado para ONG',
        'outro': 'Evento registrado'
    }
    for animal, evento, descricao, ocorrido_em in cursor.fetchall():
        historicos.setdefault(animal, []).append({
            'tipo': evento,
            'titulo': titulos_evento.get(evento, 'Evento registrado'),
            'mensagem': descricao,
            'criadaEm': serializar_data(ocorrido_em)
        })

    resultado = []
    usuario_id = session.get('usuario_id')
    for linha in linhas:
        if linha['anuncio_id'] is None and linha['criado_por'] != usuario_id:
            continue
        detalhes = {}
        if linha['detalhes_json']:
            try:
                detalhes = json.loads(linha['detalhes_json'])
            except (TypeError, ValueError):
                detalhes = {}

        origem = linha['origem_anuncio'] or 'desaparecido'
        if linha['anuncio_id'] is None or linha['status_anuncio'] in ('ativo', 'pausado', 'rascunho'):
            status = 'desaparecido' if origem == 'desaparecido' else 'resgatado'
        elif origem == 'encontrado' and linha['status_resgate'] == 'encerrado':
            status = 'adotado'
        else:
            status = 'recuperado'

        detalhes.update({
            'Raça': linha['raca'],
            'Porte': linha['porte'],
            'Cor Predominante': linha['cor_principal'],
            'Cor Secundária': linha['cor_secundaria'],
            'Cor dos Olhos': linha['cor_olhos'],
            'Tipo de Pelagem': linha['tipo_pelagem'],
            'Formato da Orelha': linha['formato_orelha'],
            'Tamanho do Rabo': linha['tamanho_rabo'],
            'Possui Mancha': 'Sim' if linha['possui_marcas'] else 'Não',
            'Parte do Corpo Manchada': linha['parte_marca'],
            'Cicatriz': 'Sim' if linha['possui_cicatriz'] else 'Não',
            'Local da Cicatriz': linha['local_cicatriz'],
            'É Castrado': 'Sim' if linha['castrado'] else 'Não'
        })
        data_evento = linha['data_evento']
        if isinstance(data_evento, datetime):
            tempo = max(0, int((datetime.now() - data_evento).total_seconds() // 3600))
        elif isinstance(data_evento, date):
            tempo = max(0, (date.today() - data_evento).days * 24)
        else:
            tempo = 0
        resultado.append({
            'id': linha['id'],
            'idBanco': linha['id'],
            'nome': linha['nome'],
            'tipo': linha['especie'],
            'status': status,
            'origemAnuncio': origem,
            'possuiAnuncio': linha['anuncio_id'] is not None,
            'localTexto': linha['localizacao'] or 'Não informado',
            'dataEvento': serializar_data(data_evento),
            'tempo': tempo,
            'descricao': linha['descricao'] or '',
            'descricaoAnuncio': linha['descricao_anuncio'] or '',
            'localizacao': linha['localizacao'],
            'cidade': linha['cidade'],
            'estado': linha['estado'],
            'data_desaparecimento': serializar_data(data_evento),
            'raca': linha['raca'],
            'porte': linha['porte'],
            'cor_principal': linha['cor_principal'],
            'cor_secundaria': linha['cor_secundaria'],
            'cor_olhos': linha['cor_olhos'],
            'tipo_pelagem': linha['tipo_pelagem'],
            'formato_orelha': linha['formato_orelha'],
            'tamanho_rabo': linha['tamanho_rabo'],
            'castrado': linha['castrado'],
            'possui_marcas': linha['possui_marcas'],
            'parte_marca': linha['parte_marca'],
            'possui_cicatriz': linha['possui_cicatriz'],
            'local_cicatriz': linha['local_cicatriz'],
            'detalhes': detalhes,
            'fotosData': fotos.get(linha['id'], []),
            'historico': historicos.get(linha['id'], []),
            'isMeuPet': usuario_id is not None and (
                linha['criado_por'] == usuario_id or linha['anuncio_usuario_id'] == usuario_id
            ),
            'criadoEm': serializar_data(linha['criado_em'])
        })
    return resultado

# ================= ROTAS DE USUÁRIO (LOGIN/CADASTRO) =================

@app.route('/login')
def pagina_login():
    if 'usuario_logado' in session:
        return redirect(url_for('home'))
    session.pop('visitante', None)
    conn = conectar_banco()
    try:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT COUNT(*)
            FROM dbo.ANIMAL a
            OUTER APPLY (
                SELECT TOP 1 ad.id, ad.tipo, ad.status, ad.resgate_id
                FROM dbo.ANUNCIO ad
                WHERE ad.animal_id = a.id AND ad.status <> 'cancelado'
                ORDER BY ad.id DESC
            ) ad
            LEFT JOIN dbo.RESGATE r ON r.id = ad.resgate_id
            WHERE a.excluido = 0
              AND ad.id IS NOT NULL
              AND (ad.status IS NULL OR ad.status NOT IN ('ativo', 'pausado', 'rascunho'))
              AND (
                  ad.tipo IS NULL
                  OR ad.tipo <> 'encontrado'
                  OR r.status IS NULL
                  OR r.status <> 'encerrado'
              )
        """)
        total_animais_recuperados = cursor.fetchone()[0]
    finally:
        conn.close()

    return render_template('login.html', total_animais_recuperados=total_animais_recuperados)

@app.route('/criar-conta', methods=['POST'])
def criar_conta():
    nome = request.form.get('nome')
    email = request.form.get('email')
    telefone = request.form.get('telefone')
    senha = request.form.get('senha')
    papel = request.form.get('papel', 'usuario')

    if not nome or not email or not senha:
        return "Preencha todos os campos obrigatórios. <a href='/login'>Voltar</a>", 400

    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        
        cursor.execute("SELECT id FROM dbo.USUARIO WHERE email = ?", (email,))
        if cursor.fetchone():
            return "Este e-mail já está cadastrado. <a href='/login'>Tentar entrar</a>", 400

        senha_hash = generate_password_hash(senha)

        cursor.execute("""
            INSERT INTO dbo.USUARIO (nome, email, senha_hash, telefone, papel, status)
            OUTPUT INSERTED.id
            VALUES (?, ?, ?, ?, ?, 'ativo')
        """, (nome, email, senha_hash, telefone, papel))
        
        usuario_id = cursor.fetchone()[0]
        conn.commit()
        conn.close()

        # Loga automaticamente após o cadastro
        session['usuario_logado'] = email
        session['usuario_nome'] = nome
        session['usuario_id'] = usuario_id
        session['papel'] = papel
        
        return redirect(url_for('home'))

    except Exception as e:
        print("ERRO AO CADASTRAR:", e)
        return f"Erro no servidor: {e}", 500

@app.route('/fazer_login', methods=['POST'])
def fazer_login():
    email = request.form.get('email')
    senha = request.form.get('senha')

    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute("SELECT id, nome, senha_hash, papel FROM dbo.USUARIO WHERE email = ?", (email,))
        usuario = cursor.fetchone()
        conn.close()

        if usuario and check_password_hash(usuario[2], senha):
            session['usuario_logado'] = email
            session['usuario_nome'] = usuario[1]
            session['usuario_id'] = usuario[0]
            session['papel'] = usuario[3]
            return redirect(url_for('home'))
        else:
            return "E-mail ou senha incorretos. <a href='/login'>Tentar novamente</a>", 401

    except Exception as e:
        print("ERRO NO LOGIN:", e)
        return f"Erro no servidor: {e}", 500

@app.route('/logout')
def logout():
    session.clear()
    return redirect(url_for('pagina_login'))

@app.route('/visitar')
def visitar():
    if 'usuario_logado' in session:
        return redirect(url_for('home'))
    session.clear()
    session['visitante'] = True
    return redirect(url_for('home'))

# ================= ROTAS DO SISTEMA E ANIMAIS =================

@app.route('/')
def home():
    if 'usuario_logado' not in session and not session.get('visitante'):
        return redirect(url_for('pagina_login'))
    return render_template('index.html')

@app.route('/config_usuario.html')
def configuracoes_usuario():
    if 'usuario_logado' not in session or 'usuario_id' not in session:
        return redirect(url_for('pagina_login'))

    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT nome, email, telefone, papel, status, foto_perfil_url
            FROM dbo.USUARIO
            WHERE id = ?
        """, (session['usuario_id'],))
        registro = cursor.fetchone()
    finally:
        if conn:
            conn.close()

    if not registro:
        return "Perfil de usuário não encontrado.", 404

    usuario = {
        'nome': registro[0],
        'email': registro[1],
        'telefone': registro[2],
        'papel': registro[3],
        'status': registro[4],
        'foto_perfil_url': registro[5]
    }
    return render_template('config_usuario.html', usuario=usuario)

@app.route('/<nome_pagina>.html')
def pagina(nome_pagina):
    paginas_publicas = {'recuperar-senha', 'redefinir-senha'}
    paginas_visitante = {'index', 'detalhe-animal'}
    autenticado = 'usuario_logado' in session
    acesso_visitante = session.get('visitante') and nome_pagina in paginas_visitante
    if not autenticado and not acesso_visitante and nome_pagina not in paginas_publicas:
        return redirect(url_for('pagina_login'))
    if nome_pagina == 'chat':
        return render_template(f'{nome_pagina}.html', mensagens_prontas=MENSAGENS_CONTATO)
    return render_template(f'{nome_pagina}.html')

@app.route('/api/perfil', methods=['GET'])
def api_perfil():
    if 'usuario_logado' not in session or 'usuario_id' not in session:
        return jsonify({"erro": "Não autorizado"}), 401

    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT nome, email, telefone, papel, status, foto_perfil_url
            FROM dbo.USUARIO
            WHERE id = ?
        """, (session['usuario_id'],))
        registro = cursor.fetchone()
        if not registro:
            return jsonify({"erro": "Perfil de usuário não encontrado."}), 404
        return jsonify({
            "nome": registro[0],
            "email": registro[1],
            "telefone": registro[2],
            "papel": registro[3],
            "status": registro[4],
            "fotoPerfilUrl": registro[5]
        })
    except Exception as erro:
        print("Erro ao buscar perfil:", erro)
        return jsonify({"erro": "Falha ao buscar o perfil no banco."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/perfil', methods=['PUT'])
def atualizar_perfil():
    if 'usuario_logado' not in session or 'usuario_id' not in session:
        return jsonify({"erro": "Não autorizado"}), 401

    dados = request.get_json(silent=True)
    if not isinstance(dados, dict):
        return jsonify({"erro": "Envie os dados do perfil em formato JSON."}), 400

    nome = dados.get('nome')
    email = dados.get('email')
    telefone = dados.get('telefone', '')
    foto_perfil = dados.get('fotoPerfil')

    if not isinstance(nome, str) or not nome.strip():
        return jsonify({"erro": "O nome é obrigatório."}), 400
    nome = nome.strip()
    if len(nome) > 150:
        return jsonify({"erro": "O nome deve ter no máximo 150 caracteres."}), 400
    if not isinstance(email, str) or not email.strip():
        return jsonify({"erro": "O e-mail é obrigatório."}), 400
    email = email.strip()
    if len(email) > 150 or not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', email):
        return jsonify({"erro": "Informe um e-mail válido com até 150 caracteres."}), 400
    if telefone is None:
        telefone = ''
    if not isinstance(telefone, str):
        return jsonify({"erro": "O telefone informado é inválido."}), 400
    telefone = telefone.strip()
    if len(telefone) > 30:
        return jsonify({"erro": "O telefone deve ter no máximo 30 caracteres."}), 400
    if foto_perfil is not None and not isinstance(foto_perfil, str):
        return jsonify({"erro": "A foto de perfil está em formato inválido."}), 400

    conn = None
    caminho_foto_nova = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute(
            "SELECT email, foto_perfil_url FROM dbo.USUARIO WHERE id = ?",
            (session['usuario_id'],)
        )
        perfil_atual = cursor.fetchone()
        if not perfil_atual:
            return jsonify({"erro": "Perfil de usuário não encontrado."}), 404

        cursor.execute(
            "SELECT 1 FROM dbo.USUARIO WHERE email = ? AND id <> ?",
            (email, session['usuario_id'])
        )
        if cursor.fetchone():
            return jsonify({"erro": "Este e-mail já está sendo usado por outra conta."}), 409

        foto_perfil_url = perfil_atual[1]
        if foto_perfil:
            try:
                fotos_salvas, caminhos_salvos = salvar_fotos([foto_perfil])
            except ValueError as erro:
                return jsonify({"erro": str(erro)}), 400
            foto_perfil_url = fotos_salvas[0]
            caminho_foto_nova = caminhos_salvos[0]

        cursor.execute("""
            UPDATE dbo.USUARIO
            SET nome = ?, email = ?, telefone = ?, foto_perfil_url = ?
            WHERE id = ?
        """, (nome, email, telefone or None, foto_perfil_url, session['usuario_id']))
        conn.commit()
        session['usuario_nome'] = nome
        session['usuario_logado'] = email

        if caminho_foto_nova and perfil_atual[1] and perfil_atual[1].startswith('/static/uploads/'):
            nome_foto_antiga = os.path.basename(perfil_atual[1])
            caminho_foto_antiga = os.path.join(app.root_path, 'static', 'uploads', nome_foto_antiga)
            if os.path.isfile(caminho_foto_antiga):
                try:
                    os.remove(caminho_foto_antiga)
                except OSError as erro:
                    print("Não foi possível remover a foto de perfil antiga:", erro)

        return jsonify({
            "nome": nome,
            "email": email,
            "telefone": telefone or None,
            "papel": session.get('papel'),
            "fotoPerfilUrl": foto_perfil_url
        })
    except pyodbc.IntegrityError as erro:
        if conn is not None:
            conn.rollback()
        remover_foto_temporaria(caminho_foto_nova)
        print("Erro de integridade ao atualizar perfil:", erro)
        return jsonify({"erro": "Este e-mail já está sendo usado por outra conta."}), 409
    except Exception as erro:
        if conn is not None:
            conn.rollback()
        remover_foto_temporaria(caminho_foto_nova)
        print("Erro ao atualizar perfil:", erro)
        return jsonify({"erro": "Falha ao atualizar o perfil no banco."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/animais')
def api_animais():
    publico = 'usuario_logado' not in session and session.get('visitante')
    if not publico and ('usuario_logado' not in session or 'usuario_id' not in session):
        return jsonify({"erro": "Não autorizado"}), 401
    conn = None
    try:
        conn = conectar_banco()
        return jsonify(buscar_animais(conn.cursor(), publico=publico))
    except Exception as erro:
        print("Erro ao buscar animais:", erro)
        return jsonify({"erro": "Falha ao buscar animais no banco."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/animais', methods=['POST'])
def criar_animal():
    if 'usuario_logado' not in session or 'usuario_id' not in session:
        return jsonify({"erro": "Não autorizado"}), 401

    dados = request.get_json(silent=True)
    if not isinstance(dados, dict):
        return jsonify({"erro": "Envie os dados do animal em formato JSON."}), 400

    nome = dados.get('nome')
    especie = dados.get('tipo')
    origem = dados.get('origemAnuncio', 'desaparecido')
    status_inicial = dados.get('status', 'desaparecido' if origem == 'desaparecido' else 'resgatado')
    descricao = dados.get('descricao', '')
    detalhes = dados.get('detalhes', {})

    if not isinstance(nome, str) or not nome.strip(): return jsonify({"erro": "O nome do animal é obrigatório."}), 400
    nome = nome.strip()
    if len(nome) > 100: return jsonify({"erro": "O nome do animal deve ter no máximo 100 caracteres."}), 400
    if especie not in ('gato', 'cachorro'): return jsonify({"erro": "A espécie informada é inválida."}), 400
    if origem not in ('desaparecido', 'encontrado'): return jsonify({"erro": "O tipo de anúncio é inválido."}), 400
    status_validos = ('desaparecido', 'recuperado') if origem == 'desaparecido' else ('resgatado', 'recuperado', 'adotado')
    if status_inicial not in status_validos: return jsonify({"erro": "O status não corresponde ao tipo de anúncio."}), 400
    if not isinstance(descricao, str) or len(descricao) > 1000: return jsonify({"erro": "A descrição deve ter no máximo 1000 caracteres."}), 400
    if not isinstance(detalhes, dict): return jsonify({"erro": "Os detalhes do animal são inválidos."}), 400

    try:
        possui_marcas = resposta_sim_nao(detalhes, 'Possui Mancha')
        parte_marca = texto_detalhe(detalhes, 'Parte do Corpo Manchada', 60)
        descricao_marcas = (f"Mancha na parte do corpo: {parte_marca}" if parte_marca else "Mancha informada no cadastro.") if possui_marcas else None

        possui_cicatriz = resposta_sim_nao(detalhes, 'Cicatriz')
        local_cicatriz = texto_detalhe(detalhes, 'Local da Cicatriz', 200)
        descricao_cicatriz = (f"Cicatriz localizada em: {local_cicatriz}" if local_cicatriz else "Cicatriz informada no cadastro.") if possui_cicatriz else None

        porte = opcao_detalhe(detalhes, 'Porte', {'pequeno': 'pequeno', 'medio': 'medio', 'grande': 'grande'})
        cor_principal = opcao_detalhe(detalhes, 'Cor Predominante', {'preto': 'preto', 'branco': 'branco', 'cinza': 'cinza', 'marrom': 'marrom', 'creme': 'bege', 'ruivo': 'laranja', 'dourado': 'amarelo', 'tigrado': 'mesclado'})
        cor_secundaria = opcao_detalhe(detalhes, 'Cor Secundária', {'nao possui': None, 'preto': 'preto', 'branco': 'branco', 'cinza': 'cinza', 'marrom': 'marrom', 'creme': 'bege', 'ruivo': 'laranja', 'dourado': 'amarelo', 'tigrado': 'mesclado'})
        cor_olhos = opcao_detalhe(detalhes, 'Cor dos Olhos', {'azul': 'azul', 'verde': 'verde', 'amarelo': 'amarelo', 'ambar': 'castanho', 'dourado': 'amarelo', 'laranja': 'outro', 'cobre': 'outro'})
        tipo_pelagem = opcao_detalhe(detalhes, 'Tipo de Pelagem', {'curta': 'curta', 'longa': 'longa', 'semilonga': 'media', 'cacheada': 'indefinida', 'ausente': 'sem_pelo'})
        formato_orelha = opcao_detalhe(detalhes, 'Formato da Orelha', {'eretas': 'eretas', 'semi-eretas': 'semi_eretas', 'caidas': 'caidas', 'dobradas': 'indefinido', 'curvadas': 'indefinido', 'alargadas': 'indefinido', 'lince': 'indefinido', 'nao sei': 'indefinido'})
        tamanho_rabo = opcao_detalhe(detalhes, 'Tamanho do Rabo', {'longo': 'longo', 'longo plumoso': 'longo', 'curto': 'curto', 'cotoco': 'curto', 'medio': 'indefinido', 'grosso': 'indefinido', 'enrolado': 'enrolado'})
        raca = texto_detalhe(detalhes, 'Raça', 100)
        castrado = resposta_sim_nao(detalhes, 'É Castrado')
        data_evento = date.fromisoformat(dados.get('dataEvento') or date.today().isoformat())
        local = dados.get('localTexto', '')
        if not isinstance(local, str) or len(local.strip()) > 300:
            raise ValueError("A localização deve ter no máximo 300 caracteres.")
        cidade = dados.get('cidade', 'Não informado')
        estado = dados.get('estado', 'ND')
        if not isinstance(cidade, str) or not cidade.strip() or len(cidade.strip()) > 100:
            raise ValueError("A cidade informada é inválida.")
        if not isinstance(estado, str) or not re.fullmatch(r'[A-Za-z]{2}', estado.strip()):
            raise ValueError("Informe a sigla do estado com duas letras.")
        detalhes_json = json.dumps(detalhes, ensure_ascii=False)
        if len(detalhes_json) > 1000:
            raise ValueError("Os detalhes informados excedem o limite permitido.")
        historico_legado = validar_historico_legado(dados.get('historico', []))
        fotos, arquivos_foto = salvar_fotos(dados.get('fotosData', []))
    except (TypeError, ValueError) as erro:
        return jsonify({"erro": str(erro)}), 400
    except Exception as erro:
        print("Erro ao preparar fotos:", erro)
        return jsonify({"erro": "Falha ao preparar as fotos no servidor."}), 500

    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO dbo.ANIMAL (nome, especie, raca, porte, cor_principal, cor_secundaria, cor_olhos, tipo_pelagem, formato_orelha, tamanho_rabo, possui_marcas, descricao_marcas, parte_marca, possui_cicatriz, descricao_cicatriz, local_cicatriz, castrado, descricao, criado_por)
            OUTPUT INSERTED.id
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (nome, especie, raca, porte, cor_principal, cor_secundaria, cor_olhos, tipo_pelagem, formato_orelha, tamanho_rabo, possui_marcas, descricao_marcas, parte_marca, possui_cicatriz, descricao_cicatriz, local_cicatriz, castrado, descricao.strip() or None, session['usuario_id']))
        animal_id = cursor.fetchone()[0]

        if origem == 'desaparecido':
            encerrado = status_inicial == 'recuperado'
            cursor.execute("""
                INSERT INTO dbo.DESAPARECIMENTO (animal_id, responsavel_id, data_desaparecimento, endereco, cidade, estado, observacoes, status, data_inicio_busca, data_fim_busca)
                OUTPUT INSERTED.id
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (animal_id, session['usuario_id'], data_evento, local.strip() or None, cidade.strip(), estado.strip().upper(), detalhes_json,
                  'reencontrado' if encerrado else 'em_busca', data_evento,
                  max(data_evento, date.today()) if encerrado else max(data_evento, date.today() + timedelta(days=365))))
            ocorrencia_id = cursor.fetchone()[0]
            cursor.execute("""
                INSERT INTO dbo.ANUNCIO (animal_id, usuario_id, desaparecimento_id, tipo, titulo, descricao, status)
                OUTPUT INSERTED.id
                VALUES (?, ?, ?, 'desaparecido', ?, ?, ?)
            """, (animal_id, session['usuario_id'], ocorrencia_id, nome, descricao.strip() or None, 'encerrado' if encerrado else 'ativo'))
        else:
            encerrado = status_inicial in ('recuperado', 'adotado')
            status_resgate = 'responsavel_encontrado' if status_inicial == 'recuperado' else ('encerrado' if status_inicial == 'adotado' else 'procurando_responsavel')
            cursor.execute("""
                INSERT INTO dbo.RESGATE (animal_id, resgatador_id, data_resgate, endereco, cidade, estado, observacoes, status, data_inicio_busca, data_fim_busca)
                OUTPUT INSERTED.id
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (animal_id, session['usuario_id'], data_evento, local.strip() or None, cidade.strip(), estado.strip().upper(), detalhes_json,
                  status_resgate, data_evento,
                  max(data_evento, date.today()) if encerrado else max(data_evento, date.today() + timedelta(days=365))))
            ocorrencia_id = cursor.fetchone()[0]
            cursor.execute("""
                INSERT INTO dbo.ANUNCIO (animal_id, usuario_id, resgate_id, tipo, titulo, descricao, status)
                OUTPUT INSERTED.id
                VALUES (?, ?, ?, 'encontrado', ?, ?, ?)
            """, (animal_id, session['usuario_id'], ocorrencia_id, nome, descricao.strip() or None, 'encerrado' if encerrado else 'ativo'))

        for indice, foto in enumerate(fotos):
            cursor.execute(
                "INSERT INTO dbo.FOTO_ANIMAL (animal_id, url, principal) VALUES (?, ?, ?)",
                (animal_id, foto, indice == 0)
            )
        if historico_legado:
            inserir_historico(cursor, animal_id, historico_legado, session['usuario_id'])
        else:
            cursor.execute("""
                INSERT INTO dbo.HISTORICO_ANIMAL (animal_id, evento, descricao, realizado_por)
                VALUES (?, ?, ?, ?)
            """, (animal_id, 'anuncio' if origem == 'desaparecido' else 'resgate',
                  'Anúncio criado.' if origem == 'desaparecido' else 'Animal encontrado e cadastrado.', session['usuario_id']))
        if encerrado and not historico_legado:
            evento_status = 'reencontro' if status_inicial == 'recuperado' else 'busca_encerrada'
            mensagem_status = 'Animal recuperado.' if status_inicial == 'recuperado' else 'Adoção registrada.'
            cursor.execute(
                "INSERT INTO dbo.HISTORICO_ANIMAL (animal_id, evento, descricao, realizado_por) VALUES (?, ?, ?, ?)",
                (animal_id, evento_status, mensagem_status, session['usuario_id'])
            )
        conn.commit()
        return jsonify({"id": animal_id, "mensagem": "Animal e anúncio salvos no banco."}), 201
    except Exception as erro:
        if conn is not None: conn.rollback()
        for caminho in arquivos_foto:
            if os.path.isfile(caminho):
                os.remove(caminho)
        print("Erro ao salvar animal no banco:", erro)
        return jsonify({"erro": "Falha ao salvar o animal no banco."}), 500
    finally:
        if conn is not None: conn.close()

@app.route('/api/animais/<int:animal_id>')
def api_animal(animal_id):
    publico = 'usuario_logado' not in session and session.get('visitante')
    if not publico and ('usuario_logado' not in session or 'usuario_id' not in session):
        return jsonify({"erro": "Não autorizado"}), 401
    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        animais = buscar_animais(cursor, animal_id, publico=publico)
        if not animais:
            return jsonify({"erro": "Animal não encontrado."}), 404
        return jsonify(animais[0])
    except Exception as erro:
        print("Erro ao buscar animal:", erro)
        return jsonify({"erro": "Falha ao buscar animal no banco."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/animais/<int:animal_id>/migrar', methods=['POST'])
def migrar_animal_legado(animal_id):
    if 'usuario_logado' not in session or 'usuario_id' not in session:
        return jsonify({"erro": "Não autorizado"}), 401
    dados = request.get_json(silent=True)
    if not isinstance(dados, dict):
        return jsonify({"erro": "Envie os dados antigos em formato JSON."}), 400

    nome = dados.get('nome')
    origem = dados.get('origemAnuncio', 'desaparecido')
    status_inicial = dados.get('status', 'desaparecido' if origem == 'desaparecido' else 'resgatado')
    descricao = dados.get('descricao', '')
    detalhes = dados.get('detalhes', {})
    if not isinstance(nome, str) or not nome.strip() or len(nome.strip()) > 100:
        return jsonify({"erro": "O nome do animal antigo é inválido."}), 400
    if origem not in ('desaparecido', 'encontrado') or not isinstance(descricao, str) or len(descricao) > 1000:
        return jsonify({"erro": "Os dados do anúncio antigo são inválidos."}), 400
    status_validos = ('desaparecido', 'recuperado') if origem == 'desaparecido' else ('resgatado', 'recuperado', 'adotado')
    if status_inicial not in status_validos:
        return jsonify({"erro": "O status antigo não corresponde ao tipo de anúncio."}), 400
    if not isinstance(detalhes, dict):
        return jsonify({"erro": "Os detalhes antigos do animal são inválidos."}), 400

    try:
        data_evento = date.fromisoformat(dados.get('dataEvento') or date.today().isoformat())
        local = dados.get('localTexto', '')
        cidade = dados.get('cidade', 'Não informado')
        estado = dados.get('estado', 'ND')
        if not isinstance(local, str) or len(local.strip()) > 300:
            raise ValueError("A localização antiga é inválida.")
        if not isinstance(cidade, str) or not cidade.strip() or len(cidade.strip()) > 100:
            raise ValueError("A cidade antiga é inválida.")
        if not isinstance(estado, str) or not re.fullmatch(r'[A-Za-z]{2}', estado.strip()):
            raise ValueError("A sigla do estado antigo é inválida.")
        detalhes_json = json.dumps(detalhes, ensure_ascii=False)
        if len(detalhes_json) > 1000:
            raise ValueError("Os detalhes antigos excedem o limite permitido.")
        historico_legado = validar_historico_legado(dados.get('historico', []))
        fotos, arquivos_foto = salvar_fotos(dados.get('fotosData', []))
    except (TypeError, ValueError) as erro:
        return jsonify({"erro": str(erro)}), 400
    except Exception as erro:
        print("Erro ao preparar fotos antigas:", erro)
        return jsonify({"erro": "Falha ao preparar as fotos antigas no servidor."}), 500

    conn = None
    arquivos_nao_usados = []
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT id FROM dbo.ANIMAL
            WHERE id = ? AND excluido = 0 AND
              (criado_por = ? OR EXISTS (
                  SELECT 1 FROM dbo.ANUNCIO
                  WHERE animal_id = dbo.ANIMAL.id AND usuario_id = ? AND status <> 'cancelado'
              ))
        """, (animal_id, session['usuario_id'], session['usuario_id']))
        if cursor.fetchone() is None:
            for caminho in arquivos_foto:
                if os.path.isfile(caminho):
                    os.remove(caminho)
            return jsonify({"erro": "Animal antigo não encontrado ou não pertence ao usuário."}), 404

        cursor.execute(
            "UPDATE dbo.ANIMAL SET nome = ?, descricao = ?, atualizado_em = SYSUTCDATETIME() WHERE id = ?",
            (nome.strip(), descricao.strip() or None, animal_id)
        )
        cursor.execute(
            "SELECT TOP 1 id FROM dbo.ANUNCIO WHERE animal_id = ? AND usuario_id = ? AND status <> 'cancelado' ORDER BY id DESC",
            (animal_id, session['usuario_id'])
        )
        anuncio = cursor.fetchone()
        if anuncio is None:
            if origem == 'desaparecido':
                encerrado = status_inicial == 'recuperado'
                cursor.execute("""
                    INSERT INTO dbo.DESAPARECIMENTO (animal_id, responsavel_id, data_desaparecimento, endereco, cidade, estado, observacoes, status, data_inicio_busca, data_fim_busca)
                    OUTPUT INSERTED.id
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (animal_id, session['usuario_id'], data_evento, local.strip() or None, cidade.strip(), estado.strip().upper(), detalhes_json,
                      'reencontrado' if encerrado else 'em_busca', data_evento,
                      max(data_evento, date.today()) if encerrado else max(data_evento, date.today() + timedelta(days=365))))
                ocorrencia_id = cursor.fetchone()[0]
                cursor.execute("""
                    INSERT INTO dbo.ANUNCIO (animal_id, usuario_id, desaparecimento_id, tipo, titulo, descricao, status)
                    VALUES (?, ?, ?, 'desaparecido', ?, ?, ?)
                """, (animal_id, session['usuario_id'], ocorrencia_id, nome.strip(), descricao.strip() or None, 'encerrado' if encerrado else 'ativo'))
            else:
                encerrado = status_inicial in ('recuperado', 'adotado')
                status_resgate = 'responsavel_encontrado' if status_inicial == 'recuperado' else ('encerrado' if status_inicial == 'adotado' else 'procurando_responsavel')
                cursor.execute("""
                    INSERT INTO dbo.RESGATE (animal_id, resgatador_id, data_resgate, endereco, cidade, estado, observacoes, status, data_inicio_busca, data_fim_busca)
                    OUTPUT INSERTED.id
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (animal_id, session['usuario_id'], data_evento, local.strip() or None, cidade.strip(), estado.strip().upper(), detalhes_json,
                      status_resgate, data_evento,
                      max(data_evento, date.today()) if encerrado else max(data_evento, date.today() + timedelta(days=365))))
                ocorrencia_id = cursor.fetchone()[0]
                cursor.execute("""
                    INSERT INTO dbo.ANUNCIO (animal_id, usuario_id, resgate_id, tipo, titulo, descricao, status)
                    VALUES (?, ?, ?, 'encontrado', ?, ?, ?)
                """, (animal_id, session['usuario_id'], ocorrencia_id, nome.strip(), descricao.strip() or None, 'encerrado' if encerrado else 'ativo'))
            if historico_legado:
                inserir_historico(cursor, animal_id, historico_legado, session['usuario_id'])
            else:
                cursor.execute(
                    "INSERT INTO dbo.HISTORICO_ANIMAL (animal_id, evento, descricao, realizado_por) VALUES (?, ?, ?, ?)",
                    (animal_id, 'anuncio' if origem == 'desaparecido' else 'resgate',
                     'Anúncio migrado do navegador.', session['usuario_id'])
                )
            if encerrado and not historico_legado:
                evento_status = 'reencontro' if status_inicial == 'recuperado' else 'busca_encerrada'
                mensagem_status = 'Animal recuperado.' if status_inicial == 'recuperado' else 'Adoção registrada.'
                cursor.execute(
                    "INSERT INTO dbo.HISTORICO_ANIMAL (animal_id, evento, descricao, realizado_por) VALUES (?, ?, ?, ?)",
                    (animal_id, evento_status, mensagem_status, session['usuario_id'])
                )
        elif historico_legado:
            inserir_historico(cursor, animal_id, historico_legado, session['usuario_id'], evitar_duplicados=True)

        cursor.execute("SELECT COUNT(*) FROM dbo.FOTO_ANIMAL WHERE animal_id = ?", (animal_id,))
        if cursor.fetchone()[0] == 0:
            for indice, foto in enumerate(fotos):
                cursor.execute(
                    "INSERT INTO dbo.FOTO_ANIMAL (animal_id, url, principal) VALUES (?, ?, ?)",
                    (animal_id, foto, indice == 0)
                )
        else:
            arquivos_nao_usados = arquivos_foto

        for caminho in arquivos_nao_usados:
            if os.path.isfile(caminho):
                os.remove(caminho)
        conn.commit()
        return jsonify({"id": animal_id, "mensagem": "Dados antigos migrados para o banco."}), 200
    except Exception as erro:
        if conn is not None:
            conn.rollback()
        for caminho in arquivos_foto:
            if os.path.isfile(caminho):
                os.remove(caminho)
        print("Erro ao migrar animal antigo:", erro)
        return jsonify({"erro": "Falha ao migrar os dados antigos do animal."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/animais/<int:animal_id>', methods=['DELETE'])
def deletar_animal(animal_id):
    if 'usuario_logado' not in session or 'usuario_id' not in session:
        return jsonify({"erro": "Não autorizado"}), 401

    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute("""
            UPDATE dbo.ANIMAL
            SET excluido = 1, atualizado_em = SYSUTCDATETIME()
            WHERE id = ? AND excluido = 0
              AND (criado_por = ? OR EXISTS (
                  SELECT 1 FROM dbo.ANUNCIO
                  WHERE animal_id = dbo.ANIMAL.id AND usuario_id = ? AND status <> 'cancelado'
              ))
        """, (animal_id, session['usuario_id'], session['usuario_id']))
        if cursor.rowcount == 0:
            return jsonify({"erro": "Animal não encontrado ou não pertence ao usuário"}), 404
        cursor.execute(
            "UPDATE dbo.ANUNCIO SET status = 'cancelado', atualizado_em = SYSUTCDATETIME() WHERE animal_id = ? AND usuario_id = ?",
            (animal_id, session['usuario_id'])
        )
        conn.commit()
        return jsonify({"mensagem": "Animal excluído com sucesso!"}), 200
    except Exception as erro:
        if conn is not None:
            conn.rollback()
        print("Erro ao excluir animal:", erro)
        return jsonify({"erro": "Falha ao excluir o animal."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/animais/<int:animal_id>', methods=['PUT'])
def editar_animal(animal_id):
    if 'usuario_logado' not in session or 'usuario_id' not in session:
        return jsonify({"erro": "Não autorizado"}), 401

    dados = request.get_json(silent=True)
    if not isinstance(dados, dict):
        return jsonify({"erro": "Envie os dados do animal em formato JSON."}), 400

    nome = dados.get('nome')
    descricao = dados.get('descricao', '')
    if not isinstance(nome, str) or not nome.strip() or len(nome.strip()) > 100:
        return jsonify({"erro": "O nome do animal é obrigatório e deve ter no máximo 100 caracteres."}), 400
    if not isinstance(descricao, str) or len(descricao) > 1000:
        return jsonify({"erro": "A descrição deve ter no máximo 1000 caracteres."}), 400

    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute("""
            UPDATE dbo.ANIMAL
            SET nome = ?, descricao = ?, atualizado_em = SYSUTCDATETIME()
            WHERE id = ? AND excluido = 0
              AND (criado_por = ? OR EXISTS (
                  SELECT 1 FROM dbo.ANUNCIO
                  WHERE animal_id = dbo.ANIMAL.id AND usuario_id = ? AND status <> 'cancelado'
              ))
        """, (nome.strip(), descricao.strip() or None, animal_id, session['usuario_id'], session['usuario_id']))
        if cursor.rowcount == 0:
            return jsonify({"erro": "Animal não encontrado ou não pertence ao usuário"}), 404
        cursor.execute(
            "UPDATE dbo.ANUNCIO SET titulo = ?, descricao = ?, atualizado_em = SYSUTCDATETIME() WHERE animal_id = ? AND usuario_id = ? AND status <> 'cancelado'",
            (nome.strip(), descricao.strip() or None, animal_id, session['usuario_id'])
        )
        cursor.execute(
            "INSERT INTO dbo.HISTORICO_ANIMAL (animal_id, evento, descricao, realizado_por) VALUES (?, 'atualizacao', ?, ?)",
            (animal_id, 'Dados do animal atualizados.', session['usuario_id'])
        )
        conn.commit()
        return jsonify({"mensagem": "Animal atualizado com sucesso!"}), 200
    except Exception as erro:
        if conn is not None:
            conn.rollback()
        print("Erro ao editar animal:", erro)
        return jsonify({"erro": "Falha ao editar o animal."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/animais/<int:animal_id>/status', methods=['PUT'])
def atualizar_status_animal(animal_id):
    if 'usuario_logado' not in session or 'usuario_id' not in session:
        return jsonify({"erro": "Não autorizado"}), 401
    dados = request.get_json(silent=True)
    novo_status = dados.get('status') if isinstance(dados, dict) else None
    if novo_status not in ('desaparecido', 'resgatado', 'recuperado', 'adotado'):
        return jsonify({"erro": "O status informado é inválido."}), 400

    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT TOP 1 ad.id, ad.tipo, ad.desaparecimento_id, ad.resgate_id
            FROM dbo.ANUNCIO ad
            WHERE ad.animal_id = ? AND ad.usuario_id = ? AND ad.status <> 'cancelado'
            ORDER BY ad.id DESC
        """, (animal_id, session['usuario_id']))
        anuncio = cursor.fetchone()
        if anuncio is None:
            return jsonify({"erro": "Anúncio não encontrado ou não pertence ao usuário."}), 404

        anuncio_id, origem, desaparecimento_id, resgate_id = anuncio
        status_validos = ('desaparecido', 'recuperado') if origem == 'desaparecido' else ('resgatado', 'recuperado', 'adotado')
        if novo_status not in status_validos:
            return jsonify({"erro": "Esse status não é válido para o tipo deste anúncio."}), 400
        encerrado = novo_status in ('recuperado', 'adotado')
        cursor.execute(
            "UPDATE dbo.ANUNCIO SET status = ?, atualizado_em = SYSUTCDATETIME() WHERE id = ?",
            ('encerrado' if encerrado else 'ativo', anuncio_id)
        )
        if origem == 'desaparecido' and desaparecimento_id:
            status_caso = 'reencontrado' if novo_status == 'recuperado' else ('encerrado' if encerrado else 'em_busca')
            cursor.execute("""
                UPDATE dbo.DESAPARECIMENTO
                SET status = ?, data_fim_busca = CASE WHEN ? = 1
                    THEN CASE WHEN data_inicio_busca > CAST(GETDATE() AS date) THEN data_inicio_busca ELSE DATEADD(year, 1, CAST(GETDATE() AS date)) END
                    ELSE CASE WHEN data_inicio_busca > CAST(GETDATE() AS date) THEN data_inicio_busca ELSE CAST(GETDATE() AS date) END END,
                    atualizado_em = SYSUTCDATETIME()
                WHERE id = ?
            """, (status_caso, not encerrado, desaparecimento_id))
        elif resgate_id:
            status_caso = 'responsavel_encontrado' if novo_status == 'recuperado' else ('encerrado' if novo_status == 'adotado' else 'procurando_responsavel')
            cursor.execute("""
                UPDATE dbo.RESGATE
                SET status = ?, data_fim_busca = CASE WHEN ? = 1
                    THEN CASE WHEN data_inicio_busca > CAST(GETDATE() AS date) THEN data_inicio_busca ELSE DATEADD(year, 1, CAST(GETDATE() AS date)) END
                    ELSE CASE WHEN data_inicio_busca > CAST(GETDATE() AS date) THEN data_inicio_busca ELSE CAST(GETDATE() AS date) END END,
                    atualizado_em = SYSUTCDATETIME()
                WHERE id = ?
            """, (status_caso, not encerrado, resgate_id))

        evento = {
            'desaparecido': ('desaparecimento', 'O anúncio foi reativado.'),
            'resgatado': ('resgate', 'O caso foi marcado como resgatado.'),
            'recuperado': ('reencontro', 'O caso foi marcado como recuperado.'),
            'adotado': ('busca_encerrada', 'O caso foi encerrado como adoção.')
        }[novo_status]
        cursor.execute(
            "INSERT INTO dbo.HISTORICO_ANIMAL (animal_id, evento, descricao, realizado_por) VALUES (?, ?, ?, ?)",
            (animal_id, evento[0], evento[1], session['usuario_id'])
        )
        conn.commit()
        return jsonify({"mensagem": "Status atualizado no banco."})
    except Exception as erro:
        if conn is not None:
            conn.rollback()
        print("Erro ao atualizar status do animal:", erro)
        return jsonify({"erro": "Falha ao atualizar o status do animal."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/animais/<int:animal_id>/historico', methods=['POST'])
def registrar_historico_animal(animal_id):
    if 'usuario_logado' not in session or 'usuario_id' not in session:
        return jsonify({"erro": "Não autorizado"}), 401
    dados = request.get_json(silent=True)
    mensagem = dados.get('mensagem', '') if isinstance(dados, dict) else ''
    tipo = dados.get('tipo') if isinstance(dados, dict) else None
    eventos = {'match': 'match', 'encontro': 'outro'}
    if tipo not in eventos or not isinstance(mensagem, str) or len(mensagem) > 1000:
        return jsonify({"erro": "Os dados do evento são inválidos."}), 400
    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute("""
            IF NOT EXISTS (
                SELECT 1 FROM dbo.ANIMAL
                WHERE id = ? AND excluido = 0 AND
                  (criado_por = ? OR EXISTS (
                    SELECT 1 FROM dbo.ANUNCIO WHERE animal_id = dbo.ANIMAL.id AND usuario_id = ?
                  ))
            )
                SELECT 0
            ELSE
                SELECT 1
        """, (animal_id, session['usuario_id'], session['usuario_id']))
        if not cursor.fetchone()[0]:
            return jsonify({"erro": "Animal não encontrado ou não pertence ao usuário."}), 404
        cursor.execute(
            "INSERT INTO dbo.HISTORICO_ANIMAL (animal_id, evento, descricao, realizado_por) VALUES (?, ?, ?, ?)",
            (animal_id, eventos[tipo], mensagem, session['usuario_id'])
        )
        conn.commit()
        return jsonify({"mensagem": "Evento salvo no banco."}), 201
    except Exception as erro:
        if conn is not None:
            conn.rollback()
        print("Erro ao registrar histórico do animal:", erro)
        return jsonify({"erro": "Falha ao registrar o histórico do animal."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/notificacoes')
def api_notificacoes():
    if 'usuario_logado' not in session or 'usuario_id' not in session:
        return jsonify({"erro": "Não autorizado"}), 401
    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT id, tipo, titulo, mensagem, lida, criada_em, conversa_contato_id
            FROM dbo.NOTIFICACAO
            WHERE usuario_id = ?
            ORDER BY criada_em DESC, id DESC
        """, (session['usuario_id'],))
        return jsonify([{
            'id': linha[0],
            'tipo': linha[1],
            'titulo': linha[2],
            'mensagem': linha[3],
            'lida': bool(linha[4]),
            'criadaEm': serializar_data(linha[5]),
            'conversaId': linha[6]
        } for linha in cursor.fetchall()])
    except Exception as erro:
        print("Erro ao buscar notificações:", erro)
        return jsonify({"erro": "Falha ao buscar notificações no banco."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/notificacoes/<int:notificacao_id>', methods=['PUT'])
def marcar_notificacao_lida(notificacao_id):
    return atualizar_notificacoes(lida=True, notificacao_id=notificacao_id)

@app.route('/api/notificacoes/marcar-todas', methods=['PUT'])
def marcar_todas_notificacoes_lidas():
    return atualizar_notificacoes(lida=True)

def atualizar_notificacoes(lida, notificacao_id=None):
    if 'usuario_logado' not in session or 'usuario_id' not in session:
        return jsonify({"erro": "Não autorizado"}), 401
    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        if notificacao_id is None:
            cursor.execute("UPDATE dbo.NOTIFICACAO SET lida = ? WHERE usuario_id = ?", (lida, session['usuario_id']))
        else:
            cursor.execute(
                "UPDATE dbo.NOTIFICACAO SET lida = ? WHERE id = ? AND usuario_id = ?",
                (lida, notificacao_id, session['usuario_id'])
            )
            if cursor.rowcount == 0:
                return jsonify({"erro": "Notificação não encontrada."}), 404
        conn.commit()
        return jsonify({"mensagem": "Notificações atualizadas."})
    except Exception as erro:
        if conn is not None:
            conn.rollback()
        print("Erro ao atualizar notificações:", erro)
        return jsonify({"erro": "Falha ao atualizar notificações no banco."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/animais/<int:animal_id>/chats')
def api_chats_animal(animal_id):
    usuario_id = session.get('usuario_id')
    if usuario_id is None:
        return jsonify({"erro": "É necessário entrar na conta para ver as conversas."}), 401

    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute(
            """SELECT COUNT(*)
               FROM dbo.CONVERSA_CONTATO
               WHERE animal_id = ? AND (usuario_1_id = ? OR usuario_2_id = ?)""",
            animal_id, usuario_id, usuario_id
        )
        total = cursor.fetchone()[0]
        return jsonify({"animal_id": animal_id, "total": total, "chats": []})
    except Exception as erro:
        print("Erro ao contar conversas do animal:", erro)
        return jsonify({"erro": "Falha ao buscar as conversas deste animal."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/conversas', methods=['GET'])
def api_conversas():
    usuario_id = session.get('usuario_id')
    if usuario_id is None:
        return jsonify({"erro": "É necessário entrar na conta para ver as conversas."}), 401

    animal_id = None
    animal_id_param = request.args.get('animal_id')
    if animal_id_param is not None:
        try:
            animal_id = int(animal_id_param)
            if animal_id <= 0:
                raise ValueError
        except ValueError:
            return jsonify({"erro": "O identificador do animal é inválido."}), 400

    filtro_animal = "AND c.animal_id = ?" if animal_id is not None else ""
    parametros = [usuario_id, usuario_id, usuario_id, usuario_id, usuario_id]
    if animal_id is not None:
        parametros.append(animal_id)

    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute(
            f"""SELECT c.id, c.animal_id, a.nome AS animal_nome,
                       CASE WHEN c.usuario_1_id = ? THEN u2.nome ELSE u1.nome END AS outro_usuario_nome,
                       CASE WHEN c.usuario_1_id = ? THEN u2.papel ELSE u1.papel END AS outro_usuario_papel,
                       ultima.mensagem AS ultima_mensagem, ultima.enviada_em AS ultima_em,
                       (SELECT COUNT(*) FROM dbo.MENSAGEM_CONTATO m
                        WHERE m.conversa_id = c.id AND m.usuario_id <> ? AND m.lida = 0) AS nao_lidas
                FROM dbo.CONVERSA_CONTATO c
                JOIN dbo.ANIMAL a ON a.id = c.animal_id
                JOIN dbo.USUARIO u1 ON u1.id = c.usuario_1_id
                JOIN dbo.USUARIO u2 ON u2.id = c.usuario_2_id
                OUTER APPLY (
                    SELECT TOP (1) m.mensagem, m.enviada_em
                    FROM dbo.MENSAGEM_CONTATO m
                    WHERE m.conversa_id = c.id
                    ORDER BY m.id DESC
                ) ultima
                WHERE (c.usuario_1_id = ? OR c.usuario_2_id = ?) {filtro_animal}
                ORDER BY c.atualizado_em DESC, c.id DESC""",
            *parametros
        )
        conversas = []
        for linha in cursor.fetchall():
            conversas.append({
                "id": linha[0],
                "animal_id": linha[1],
                "animal_nome": linha[2],
                "outro_usuario_nome": linha[3],
                "outro_usuario_papel": linha[4],
                "ultima_mensagem": linha[5],
                "ultima_em": serializar_data(linha[6]),
                "nao_lidas": linha[7]
            })
        return jsonify({"conversas": conversas})
    except Exception as erro:
        print("Erro ao listar conversas:", erro)
        return jsonify({"erro": "Falha ao carregar as conversas."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/conversas/<int:conversa_id>', methods=['GET'])
def api_conversa(conversa_id):
    usuario_id = session.get('usuario_id')
    if usuario_id is None:
        return jsonify({"erro": "É necessário entrar na conta para ver as mensagens."}), 401

    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute(
            """SELECT c.animal_id, a.nome AS animal_nome,
                      CASE WHEN c.usuario_1_id = ? THEN u2.nome ELSE u1.nome END AS outro_usuario_nome,
                      CASE WHEN c.usuario_1_id = ? THEN u2.papel ELSE u1.papel END AS outro_usuario_papel
               FROM dbo.CONVERSA_CONTATO c
               JOIN dbo.ANIMAL a ON a.id = c.animal_id
               JOIN dbo.USUARIO u1 ON u1.id = c.usuario_1_id
               JOIN dbo.USUARIO u2 ON u2.id = c.usuario_2_id
               WHERE c.id = ? AND (c.usuario_1_id = ? OR c.usuario_2_id = ?)""",
            usuario_id, usuario_id, conversa_id, usuario_id, usuario_id
        )
        conversa = cursor.fetchone()
        if conversa is None:
            return jsonify({"erro": "Conversa não encontrada."}), 404

        cursor.execute(
            """UPDATE dbo.MENSAGEM_CONTATO
               SET lida = 1
               WHERE conversa_id = ? AND usuario_id <> ? AND lida = 0""",
            conversa_id, usuario_id
        )
        cursor.execute(
            """SELECT id, usuario_id, mensagem, enviada_em
               FROM dbo.MENSAGEM_CONTATO
               WHERE conversa_id = ?
               ORDER BY id""",
            conversa_id
        )
        mensagens = [{
            "id": linha[0],
            "mensagem": linha[2],
            "enviada_em": serializar_data(linha[3]),
            "minha": linha[1] == usuario_id
        } for linha in cursor.fetchall()]
        conn.commit()
        return jsonify({
            "conversa": {
                "id": conversa_id,
                "animal_id": conversa[0],
                "animal_nome": conversa[1],
                "outro_usuario_nome": conversa[2],
                "outro_usuario_papel": conversa[3]
            },
            "mensagens": mensagens
        })
    except Exception as erro:
        if conn is not None:
            conn.rollback()
        print("Erro ao carregar conversa:", erro)
        return jsonify({"erro": "Falha ao carregar as mensagens."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/animais/<int:animal_id>/conversa', methods=['POST'])
def api_criar_conversa(animal_id):
    usuario_id = session.get('usuario_id')
    if usuario_id is None:
        return jsonify({"erro": "É necessário entrar na conta para iniciar uma conversa."}), 401

    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute(
            """SELECT TOP (1) ad.usuario_id, a.nome
               FROM dbo.ANIMAL a
               CROSS APPLY (
                   SELECT TOP (1) anuncio.usuario_id, anuncio.status
                   FROM dbo.ANUNCIO anuncio
                   WHERE anuncio.animal_id = a.id AND anuncio.status <> 'cancelado'
                   ORDER BY anuncio.id DESC
               ) ad
               JOIN dbo.USUARIO u ON u.id = ad.usuario_id AND u.status = 'ativo'
               WHERE a.id = ? AND a.excluido = 0 AND ad.status = 'ativo'""",
            animal_id
        )
        dono = cursor.fetchone()
        if dono is None:
            return jsonify({"erro": "Este animal não possui um anúncio ativo para contato."}), 404

        dono_id = dono[0]
        if dono_id == usuario_id:
            return jsonify({"erro": "Você não pode iniciar uma conversa com a própria conta."}), 409

        usuario_1_id, usuario_2_id = sorted((usuario_id, dono_id))
        cursor.execute(
            """SELECT id
               FROM dbo.CONVERSA_CONTATO WITH (UPDLOCK, HOLDLOCK)
               WHERE animal_id = ? AND usuario_1_id = ? AND usuario_2_id = ?""",
            animal_id, usuario_1_id, usuario_2_id
        )
        existente = cursor.fetchone()
        criada = existente is None
        if criada:
            cursor.execute(
                """INSERT INTO dbo.CONVERSA_CONTATO (animal_id, usuario_1_id, usuario_2_id)
                   OUTPUT INSERTED.id
                   VALUES (?, ?, ?)""",
                animal_id, usuario_1_id, usuario_2_id
            )
            conversa_id = cursor.fetchone()[0]
        else:
            conversa_id = existente[0]
        conn.commit()
        return jsonify({
            "id": conversa_id,
            "animal_id": animal_id,
            "animal_nome": dono[1],
            "criada": criada
        }), 201 if criada else 200
    except Exception as erro:
        if conn is not None:
            conn.rollback()
        print("Erro ao iniciar conversa:", erro)
        return jsonify({"erro": "Não foi possível iniciar a conversa."}), 500
    finally:
        if conn is not None:
            conn.close()

@app.route('/api/conversas/<int:conversa_id>/mensagens', methods=['POST'])
def api_enviar_mensagem_conversa(conversa_id):
    usuario_id = session.get('usuario_id')
    if usuario_id is None:
        return jsonify({"erro": "É necessário entrar na conta para enviar mensagens."}), 401

    dados = request.get_json(silent=True)
    if not isinstance(dados, dict):
        return jsonify({"erro": "A mensagem enviada é inválida."}), 400
    mensagem = dados.get('mensagem')
    if not isinstance(mensagem, str) or mensagem not in MENSAGENS_CONTATO:
        return jsonify({"erro": "Escolha uma das mensagens prontas."}), 400

    conn = None
    try:
        conn = conectar_banco()
        cursor = conn.cursor()
        cursor.execute(
            """SELECT CASE WHEN c.usuario_1_id = ? THEN c.usuario_2_id ELSE c.usuario_1_id END,
                      a.nome, remetente.nome
               FROM dbo.CONVERSA_CONTATO c
               JOIN dbo.ANIMAL a ON a.id = c.animal_id
               JOIN dbo.USUARIO remetente ON remetente.id = ?
               WHERE c.id = ? AND (c.usuario_1_id = ? OR c.usuario_2_id = ?)""",
            usuario_id, usuario_id, conversa_id, usuario_id, usuario_id
        )
        destinatario = cursor.fetchone()
        if destinatario is None:
            return jsonify({"erro": "Conversa não encontrada."}), 404

        cursor.execute(
            """INSERT INTO dbo.MENSAGEM_CONTATO (conversa_id, usuario_id, mensagem)
               OUTPUT INSERTED.id, INSERTED.enviada_em
               VALUES (?, ?, ?)""",
            conversa_id, usuario_id, mensagem
        )
        mensagem_salva = cursor.fetchone()
        cursor.execute(
            "UPDATE dbo.CONVERSA_CONTATO SET atualizado_em = SYSUTCDATETIME() WHERE id = ?",
            conversa_id
        )
        cursor.execute(
            """INSERT INTO dbo.NOTIFICACAO
                   (usuario_id, match_id, conversa_contato_id, tipo, titulo, mensagem)
               VALUES (?, NULL, ?, 'chat', ?, ?)""",
            destinatario[0],
            conversa_id,
            "Nova mensagem no chat",
            f"Você recebeu uma nova mensagem de {destinatario[2]} sobre {destinatario[1]}."
        )
        conn.commit()
        return jsonify({
            "id": mensagem_salva[0],
            "mensagem": mensagem,
            "enviada_em": serializar_data(mensagem_salva[1])
        }), 201
    except Exception as erro:
        if conn is not None:
            conn.rollback()
        print("Erro ao enviar mensagem:", erro)
        return jsonify({"erro": "Não foi possível enviar a mensagem."}), 500
    finally:
        if conn is not None:
            conn.close()

if __name__ == '__main__':
    app.run(host='127.0.0.1', port=5000, debug=True) # Mudei debug para True para facilitar sua vida