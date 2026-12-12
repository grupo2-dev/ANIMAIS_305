document.addEventListener('DOMContentLoaded', async function () {

  /* ============================================================
     01. DADOS DO BANCO
     ============================================================ */
  const db = {
    animais: [],
    carregar: async function() {
      var resposta = await fetch('/api/animais');
      var dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.erro || 'Falha ao carregar os animais.');
      if (!Array.isArray(dados)) throw new Error('O servidor retornou uma lista de animais inválida.');
      this.animais = dados;
    },
    getAnimais: function() { return this.animais; },
    salvarAnimal: async function(novoAnimal) {
      var resposta = await fetch('/api/animais', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(novoAnimal)
      });
      var dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.erro || 'Falha ao salvar o animal.');
      await this.carregar();
      return this.animais.find(function(animal) { return animal.id === dados.id; });
    },
    registrarHistorico: async function(animalId, evento) {
      var resposta = await fetch('/api/animais/' + encodeURIComponent(animalId) + '/historico', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tipo: evento.tipo, mensagem: evento.mensagem })
      });
      var dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.erro || 'Falha ao salvar o histórico.');
      await this.carregar();
    },
    atualizarStatus: async function(id, novoStatus) {
      var resposta = await fetch('/api/animais/' + encodeURIComponent(id) + '/status', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: novoStatus })
      });
      var dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.erro || 'Falha ao atualizar o status.');
      await this.carregar();
    }
  };

  async function migrarDadosLegados() {
    var chaveAnimais = '@PetMatch:animais';
    var dadosAntigos = localStorage.getItem(chaveAnimais);
    if (dadosAntigos !== null) {
      var animaisAntigos = JSON.parse(dadosAntigos);
      if (!Array.isArray(animaisAntigos)) throw new Error('Os dados antigos dos animais estão inválidos.');
      for (var animalLegado of animaisAntigos) {
        if (!animalLegado || !animalLegado.isMeuPet || !animalLegado.criadoEm) continue;
        var urlMigracao = animalLegado.idBanco
          ? '/api/animais/' + encodeURIComponent(animalLegado.idBanco) + '/migrar'
          : '/api/animais';
        var resposta = await fetch(urlMigracao, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nome: animalLegado.nome,
            tipo: animalLegado.tipo,
            status: animalLegado.status,
            origemAnuncio: animalLegado.origemAnuncio === 'encontrado' ? 'encontrado' : 'desaparecido',
            descricao: animalLegado.descricao || '',
            detalhes: animalLegado.detalhes || {},
            localTexto: animalLegado.localTexto || '',
            cidade: animalLegado.cidade || (animalLegado.detalhes && animalLegado.detalhes.Cidade) || 'Não informado',
            estado: animalLegado.estado || (animalLegado.detalhes && animalLegado.detalhes['Estado (UF)']) || 'ND',
            dataEvento: animalLegado.dataEvento || '',
            historico: animalLegado.historico || [],
            fotosData: (animalLegado.fotosData || []).filter(function(foto) {
              return typeof foto === 'string' && foto.indexOf('data:image/') === 0;
            })
          })
        });
        var resultado = await resposta.json();
        if (!resposta.ok || !Number.isInteger(resultado.id)) {
          throw new Error(resultado.erro || 'Não foi possível migrar um animal antigo.');
        }
        animalLegado.idBanco = resultado.id;
        localStorage.setItem(chaveAnimais, JSON.stringify(animaisAntigos));
      }
      localStorage.removeItem(chaveAnimais);
    }
    localStorage.removeItem('@PetMatch:perfil-usuario');
    localStorage.removeItem('@PetMatch:notificacoes');
  }

  var isVisitor = document.body.dataset.visitante === 'true';
  if (!document.body.classList.contains('pagina-login')) {
    var erroBancoInicial = null;
    if (!isVisitor) {
      try {
        await migrarDadosLegados();
      } catch (erroBanco) {
        console.error('Erro ao migrar dados antigos:', erroBanco);
        erroBancoInicial = erroBanco;
      }
    }
    try {
      await db.carregar();
    } catch (erroBanco) {
      console.error('Erro ao carregar dados do banco:', erroBanco);
      erroBancoInicial = erroBanco;
    }
    if (erroBancoInicial) {
      var avisoBanco = document.createElement('p');
      avisoBanco.className = 'erro-banco';
      avisoBanco.setAttribute('role', 'alert');
      avisoBanco.textContent = 'Não foi possível carregar todos os dados do banco. ' + erroBancoInicial.message;
      document.body.prepend(avisoBanco);
    }
  }

  function getFoto(animal) {
    if (animal.fotosData && animal.fotosData.length > 0) return animal.fotosData[0];
    return document.body.dataset.staticFotos + 'foto' + ((animal.id - 1) % 20 + 1) + '.jpg';
  }

  if (document.body.classList.contains('pagina-chat')) {
    var animaisDoUsuario = db.getAnimais().filter(function(animal) { return animal.isMeuPet === true; });
    var totalResgatados = animaisDoUsuario.filter(function(animal) { return animal.status === 'resgatado'; }).length;
    var totalDesaparecidos = animaisDoUsuario.filter(function(animal) { return animal.status === 'desaparecido'; }).length;
    if (totalResgatados > totalDesaparecidos) document.body.classList.add('chat-tema-resgatados');
    else if (totalDesaparecidos > totalResgatados) document.body.classList.add('chat-tema-desaparecidos');
  }

  /* ============================================================
     02. NAVEGAÇÃO E MENUS
     ============================================================ */
  var btnUser   = document.getElementById('btn-user');
  var btnNotif  = document.getElementById('btn-notif');
  var areaUser  = document.getElementById('area-user');
  var btnFechar = document.getElementById('btn-fechar-user');
  var dropNotif = document.getElementById('dropdown-notif');

  function criarOpcaoPerfil(container, href, icone, texto, classe) {
    var opcao = document.createElement('a');
    opcao.href = href;
    opcao.className = 'area-user-opcao' + (classe ? ' ' + classe : '');
    var iconeElemento = document.createElement('i');
    iconeElemento.className = icone;
    iconeElemento.setAttribute('aria-hidden', 'true');
    opcao.appendChild(iconeElemento);
    opcao.appendChild(document.createTextNode(' ' + texto));
    container.appendChild(opcao);
  }

  if (btnUser && !areaUser && !isVisitor) {
    areaUser = document.createElement('div');
    areaUser.id = 'area-user';
    areaUser.className = 'area-user';
    btnFechar = document.createElement('button');
    btnFechar.id = 'btn-fechar-user';
    btnFechar.className = 'btn-fechar-user';
    btnFechar.type = 'button';
    btnFechar.setAttribute('aria-label', 'Fechar menu do usuário');
    var iconeFecharPerfil = document.createElement('i');
    iconeFecharPerfil.className = 'fas fa-times';
    iconeFecharPerfil.setAttribute('aria-hidden', 'true');
    btnFechar.appendChild(iconeFecharPerfil);

    var conteudoPerfil = document.createElement('div');
    conteudoPerfil.className = 'area-user-conteudo';
    conteudoPerfil.setAttribute('data-server-profile', '');
    var nomePerfilNovo = document.createElement('h2');
    nomePerfilNovo.className = 'area-user-nome';
    var emailPerfilNovo = document.createElement('p');
    emailPerfilNovo.className = 'area-user-email';
    var opcoesPerfil = document.createElement('div');
    opcoesPerfil.className = 'area-user-opcoes';
    criarOpcaoPerfil(opcoesPerfil, '/config_usuario.html', 'fas fa-user', 'Meu perfil');
    criarOpcaoPerfil(opcoesPerfil, '/meupet.html', 'fas fa-paw', 'Meus animais');
    criarOpcaoPerfil(opcoesPerfil, '/config_usuario.html', 'fas fa-cog', 'Configurações');
    criarOpcaoPerfil(opcoesPerfil, '/logout', 'fas fa-sign-out-alt', 'Sair', 'area-user-sair');
    conteudoPerfil.appendChild(nomePerfilNovo);
    conteudoPerfil.appendChild(emailPerfilNovo);
    conteudoPerfil.appendChild(opcoesPerfil);
    areaUser.appendChild(btnFechar);
    areaUser.appendChild(conteudoPerfil);
    document.body.appendChild(areaUser);
  }

  var areaUserConteudo = areaUser && areaUser.querySelector('.area-user-conteudo');
  var dadosPerfil = null;
  var erroPerfil = null;
  if (btnUser && !isVisitor && !document.body.classList.contains('pagina-login')) {
    try {
      var respostaPerfil = await fetch('/api/perfil');
      var resultadoPerfil = await respostaPerfil.json();
      if (!respostaPerfil.ok) throw new Error(resultadoPerfil.erro || 'Falha ao carregar o perfil.');
      dadosPerfil = resultadoPerfil;
    } catch (erroCarregamentoPerfil) {
      erroPerfil = erroCarregamentoPerfil;
      console.error('Erro ao carregar o perfil:', erroCarregamentoPerfil);
    }
  }

  function iniciaisPerfil(nome) {
    var partes = (nome || '').trim().split(/\s+/).filter(Boolean);
    return partes.length > 1
      ? (partes[0][0] + partes[partes.length - 1][0]).toLocaleUpperCase()
      : (partes[0] ? partes[0][0].toLocaleUpperCase() : '?');
  }

  function atualizarPerfilNaPagina(perfil) {
    if (!perfil) return;
    var nome = perfil.nome || 'Seu perfil';
    var email = perfil.email || 'E-mail não informado';
    var iniciais = iniciaisPerfil(nome);

    document.querySelectorAll('.area-user-nome').forEach(function(elemento) { elemento.textContent = nome; });
    document.querySelectorAll('.area-user-email').forEach(function(elemento) { elemento.textContent = email; });

    if (areaUserConteudo) {
      var fotoArea = areaUserConteudo.querySelector('.area-user-foto');
      if (!fotoArea) {
        fotoArea = document.createElement('img');
        fotoArea.className = 'area-user-foto';
        fotoArea.alt = 'Foto do usuário';
        areaUserConteudo.insertBefore(fotoArea, areaUserConteudo.firstChild);
      }
      var inicialArea = areaUserConteudo.querySelector('.area-user-inicial');
      if (!inicialArea) {
        inicialArea = document.createElement('span');
        inicialArea.className = 'area-user-inicial';
        inicialArea.setAttribute('aria-hidden', 'true');
        fotoArea.insertAdjacentElement('afterend', inicialArea);
      }
      inicialArea.textContent = iniciais;
      fotoArea.alt = 'Foto de ' + nome;
      fotoArea.hidden = !perfil.fotoPerfilUrl;
      inicialArea.hidden = Boolean(perfil.fotoPerfilUrl);
      if (perfil.fotoPerfilUrl) fotoArea.src = perfil.fotoPerfilUrl;
    }

    document.querySelectorAll('.nav-user-foto').forEach(function(botao) {
      if (botao.tagName !== 'BUTTON') return;
      var fotoNav = botao.querySelector('img');
      var inicialNav = botao.querySelector('.nav-user-inicial');
      if (perfil.fotoPerfilUrl) {
        if (!fotoNav) {
          fotoNav = document.createElement('img');
          botao.replaceChildren(fotoNav);
        }
        fotoNav.src = perfil.fotoPerfilUrl;
        fotoNav.alt = 'Foto de ' + nome;
        if (inicialNav) inicialNav.remove();
      } else {
        if (fotoNav) fotoNav.remove();
        if (!inicialNav) {
          inicialNav = document.createElement('span');
          inicialNav.className = 'nav-user-inicial';
          botao.replaceChildren(inicialNav);
        }
        inicialNav.textContent = iniciais;
      }
    });

    var nomeConfig = document.getElementById('config-nome');
    var emailConfig = document.getElementById('config-email-display');
    var avatarConfig = document.getElementById('config-avatar-inicial');
    var fotoConfig = document.getElementById('config-foto-perfil');
    var inputNome = document.getElementById('perfil-nome');
    var inputEmail = document.getElementById('perfil-email');
    var inputTelefone = document.getElementById('perfil-telefone');
    if (nomeConfig) nomeConfig.textContent = nome;
    if (emailConfig) emailConfig.textContent = email;
    if (avatarConfig) {
      avatarConfig.textContent = iniciais;
      avatarConfig.hidden = Boolean(perfil.fotoPerfilUrl);
    }
    if (fotoConfig) {
      fotoConfig.hidden = !perfil.fotoPerfilUrl;
      if (perfil.fotoPerfilUrl) fotoConfig.src = perfil.fotoPerfilUrl;
    }
    if (inputNome) inputNome.value = perfil.nome || '';
    if (inputEmail) inputEmail.value = perfil.email || '';
    if (inputTelefone) inputTelefone.value = perfil.telefone || '';
    var dadosNome = document.getElementById('config-dado-nome');
    var dadosEmail = document.getElementById('config-dado-email');
    var dadosTelefone = document.getElementById('config-dado-telefone');
    if (dadosNome) dadosNome.textContent = nome;
    if (dadosEmail) dadosEmail.textContent = email;
    if (dadosTelefone) dadosTelefone.textContent = perfil.telefone || 'Não informado';
  }

  if (dadosPerfil) atualizarPerfilNaPagina(dadosPerfil);
  else if (erroPerfil) {
    var perfilStatusErro = document.getElementById('perfil-form-status');
    if (perfilStatusErro) perfilStatusErro.textContent = 'Não foi possível carregar os dados do perfil. ' + erroPerfil.message;
  }

  if (areaUserConteudo) {
    var nomePerfil = areaUserConteudo.querySelector('.area-user-nome');
    document.querySelectorAll('.chat-lista').forEach(function (listaChat) {
      if (!nomePerfil || listaChat.querySelector('.chat-perfil-ativo')) return;
      var perfilChat = document.createElement('div');
      perfilChat.className = 'chat-perfil-ativo';
      var nomeChat = document.createElement('strong');
      nomeChat.textContent = nomePerfil.textContent;
      perfilChat.appendChild(nomeChat);
      var tituloListaChat = listaChat.querySelector('.chat-lista-titulo');
      if (tituloListaChat) tituloListaChat.insertAdjacentElement('afterend', perfilChat);
      else listaChat.appendChild(perfilChat);
    });
  }

  if (btnUser && areaUser) btnUser.addEventListener('click', function (e) { e.stopPropagation(); areaUser.classList.add('show'); });
  if (btnFechar && areaUser) btnFechar.addEventListener('click', function () { areaUser.classList.remove('show'); });
  document.querySelectorAll('.area-user-opcao').forEach(function(opcao) {
    if (opcao.tagName !== 'BUTTON') return;
    opcao.addEventListener('click', function() {
      var textoOpcao = opcao.textContent.trim().toLocaleLowerCase();
      if (textoOpcao.indexOf('meus animais') !== -1) window.location.href = '/meupet.html';
      else if (textoOpcao.indexOf('conversa') !== -1 || textoOpcao.indexOf('chat') !== -1) window.location.href = '/chat.html';
      else if (textoOpcao.indexOf('sair') !== -1) window.location.href = '/logout';
      else if (textoOpcao.indexOf('perfil') !== -1 || textoOpcao.indexOf('configura') !== -1) window.location.href = '/config_usuario.html';
    });
  });

  var formularioPerfil = document.getElementById('form-perfil');
  if (formularioPerfil) {
    var campoFotoPerfil = document.getElementById('perfil-foto');
    var statusFotoPerfil = document.getElementById('perfil-foto-status');
    var statusFormularioPerfil = document.getElementById('perfil-form-status');
    var botaoSalvarPerfil = formularioPerfil.querySelector('button[type="submit"]');

    if (campoFotoPerfil) {
      campoFotoPerfil.addEventListener('change', function() {
        var arquivoFoto = campoFotoPerfil.files && campoFotoPerfil.files[0];
        if (!arquivoFoto) {
          if (statusFotoPerfil) statusFotoPerfil.textContent = '';
          return;
        }
        if (['image/jpeg', 'image/png', 'image/webp'].indexOf(arquivoFoto.type) === -1) {
          campoFotoPerfil.value = '';
          if (statusFotoPerfil) statusFotoPerfil.textContent = 'Escolha uma imagem JPEG, PNG ou WEBP.';
          return;
        }
        if (arquivoFoto.size > 3 * 1024 * 1024) {
          campoFotoPerfil.value = '';
          if (statusFotoPerfil) statusFotoPerfil.textContent = 'A foto deve ter até 3 MB.';
          return;
        }
        if (statusFotoPerfil) statusFotoPerfil.textContent = 'A nova foto será salva junto com as alterações.';
      });
    }

    formularioPerfil.addEventListener('submit', async function(evento) {
      evento.preventDefault();
      if (statusFormularioPerfil) statusFormularioPerfil.textContent = '';
      if (botaoSalvarPerfil) botaoSalvarPerfil.disabled = true;
      try {
        var fotoDataUrl = null;
        var arquivoSelecionado = campoFotoPerfil && campoFotoPerfil.files && campoFotoPerfil.files[0];
        if (arquivoSelecionado) {
          fotoDataUrl = await new Promise(function(resolve, reject) {
            var leitor = new FileReader();
            leitor.onload = function() {
              if (typeof leitor.result === 'string') resolve(leitor.result);
              else reject(new Error('Não foi possível ler a foto selecionada.'));
            };
            leitor.onerror = function() { reject(new Error('Não foi possível ler a foto selecionada.')); };
            leitor.readAsDataURL(arquivoSelecionado);
          });
        }

        var dadosParaSalvar = {
          nome: document.getElementById('perfil-nome').value,
          email: document.getElementById('perfil-email').value,
          telefone: document.getElementById('perfil-telefone').value
        };
        if (fotoDataUrl) dadosParaSalvar.fotoPerfil = fotoDataUrl;

        var respostaSalvarPerfil = await fetch('/api/perfil', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(dadosParaSalvar)
        });
        var resultadoSalvarPerfil = await respostaSalvarPerfil.json();
        if (!respostaSalvarPerfil.ok) throw new Error(resultadoSalvarPerfil.erro || 'Não foi possível salvar o perfil.');

        dadosPerfil = resultadoSalvarPerfil;
        atualizarPerfilNaPagina(dadosPerfil);
        if (campoFotoPerfil) campoFotoPerfil.value = '';
        if (statusFotoPerfil) statusFotoPerfil.textContent = '';
        if (statusFormularioPerfil) statusFormularioPerfil.textContent = 'Perfil atualizado com sucesso.';
      } catch (erroSalvarPerfil) {
        console.error('Erro ao salvar o perfil:', erroSalvarPerfil);
        if (statusFormularioPerfil) statusFormularioPerfil.textContent = erroSalvarPerfil.message;
      } finally {
        if (botaoSalvarPerfil) botaoSalvarPerfil.disabled = false;
      }
    });
  }

  if (btnNotif) {
    var notifications = [];
    var erroCarregamentoNotificacoes = '';

    var notificationTypes = {
      novo_match: { label: 'Match', icon: 'fas fa-paw', href: 'matches.html' },
      match_confirmado: { label: 'Match confirmado', icon: 'fas fa-paw', href: 'matches.html' },
      match_rejeitado: { label: 'Match encerrado', icon: 'fas fa-paw', href: 'matches.html' },
      prazo_busca: { label: 'Prazo', icon: 'fas fa-hourglass-half', href: 'chat.html' },
      agendamento: { label: 'Agendamento', icon: 'fas fa-calendar-check', href: 'chat.html' },
      chat: { label: 'Mensagem', icon: 'fas fa-comments', href: 'chat.html' },
      ong: { label: 'ONG', icon: 'fas fa-hand-holding-heart', href: 'meupet.html' },
      sistema: { label: 'Sistema', icon: 'fas fa-bell', href: 'index.html' }
    };
    if (!dropNotif) {
      dropNotif = document.createElement('div');
      dropNotif.id = 'dropdown-notif';
      document.body.appendChild(dropNotif);
    }
    dropNotif.className = 'notif-dropdown';
    dropNotif.setAttribute('aria-label', 'Lista de notificações');
    dropNotif.innerHTML =
      '<h3 class="notif-titulo"><i class="fas fa-bell" aria-hidden="true"></i> Notificações <span id="notif-total" class="notif-total"></span></h3>' +
      '<div class="notif-controles">' +
        '<div class="notif-filtros" role="group" aria-label="Filtrar notificações">' +
          '<button type="button" class="notif-filtro ativo" data-notif-filter="todas" aria-pressed="true">Todas</button>' +
          '<button type="button" class="notif-filtro" data-notif-filter="nao-lidas" aria-pressed="false">Não lidas <span id="notif-nao-lidas"></span></button>' +
        '</div>' +
        '<button type="button" class="notif-marcar-todas" id="notif-marcar-todas">Marcar todas como lidas</button>' +
      '</div>' +
      '<p class="notif-vazio" id="notif-vazio" hidden></p>' +
      '<div class="notif-lista" id="notif-lista" role="list" aria-live="polite"></div>';

    var notificationList = document.getElementById('notif-lista');
    var notificationEmpty = document.getElementById('notif-vazio');
    var notificationBadge = btnNotif.querySelector('.notif-contador');
    if (!notificationBadge) {
      notificationBadge = document.createElement('span');
      notificationBadge.className = 'notif-contador';
      notificationBadge.setAttribute('aria-hidden', 'true');
      btnNotif.appendChild(notificationBadge);
    }
    btnNotif.type = 'button';
    btnNotif.setAttribute('aria-controls', 'dropdown-notif');
    btnNotif.setAttribute('aria-expanded', 'false');

    function atualizarContadorNotificacoes() {
      var naoLidas = notifications.filter(function (notification) { return !notification.lida; }).length;
      notificationBadge.hidden = naoLidas === 0;
      notificationBadge.textContent = naoLidas > 99 ? '99+' : String(naoLidas);
      btnNotif.setAttribute('aria-label', naoLidas + (naoLidas === 1 ? ' notificação não lida' : ' notificações não lidas'));
      document.getElementById('notif-total').textContent = '(' + notifications.length + ')';
      document.getElementById('notif-nao-lidas').textContent = '(' + naoLidas + ')';
      document.getElementById('notif-marcar-todas').disabled = naoLidas === 0;
    }

    var filtroNotificacoes = 'todas';
    function renderizarNotificacoes() {
      var visiveis = notifications.filter(function (notification) {
        return filtroNotificacoes === 'todas' || !notification.lida;
      });
      notificationList.innerHTML = '';
      visiveis.forEach(function (notification) {
        if (!Object.prototype.hasOwnProperty.call(notificationTypes, notification.tipo)) return;
        var tipo = notificationTypes[notification.tipo];

        var item = document.createElement('a');
        item.className = 'notif-item ' + (notification.lida ? 'lida' : 'nao-lida');
        item.href = tipo.href;
        if (notification.tipo === 'chat' && notification.conversaId != null) {
          item.href = 'chat.html?chat_id=' + encodeURIComponent(notification.conversaId);
        }
        item.dataset.notifId = notification.id;
        item.setAttribute('role', 'listitem');

        var icone = document.createElement('i');
        icone.className = tipo.icon + ' notif-item-icone';
        icone.setAttribute('aria-hidden', 'true');
        item.appendChild(icone);

        var conteudo = document.createElement('span');
        conteudo.className = 'notif-item-conteudo';
        var categoria = document.createElement('span');
        categoria.className = 'notif-item-tipo';
        categoria.textContent = tipo.label;
        var titulo = document.createElement('strong');
        titulo.className = 'notif-item-titulo';
        titulo.textContent = notification.titulo;
        var mensagem = document.createElement('span');
        mensagem.className = 'notif-item-mensagem';
        mensagem.textContent = notification.mensagem;
        var data = document.createElement('time');
        data.className = 'notif-item-data';
        var criadaEm = new Date(notification.criadaEm);
        data.textContent = isNaN(criadaEm.getTime()) ? 'Recente' : criadaEm.toLocaleString('pt-BR');
        conteudo.appendChild(categoria);
        conteudo.appendChild(titulo);
        conteudo.appendChild(mensagem);
        conteudo.appendChild(data);
        item.appendChild(conteudo);
        notificationList.appendChild(item);
      });

      notificationEmpty.hidden = visiveis.length > 0;
      notificationEmpty.textContent = erroCarregamentoNotificacoes || (filtroNotificacoes === 'nao-lidas'
        ? 'Você está em dia: não há notificações não lidas.'
        : 'Nenhuma notificação por enquanto.');
      document.querySelectorAll('[data-notif-filter]').forEach(function (botao) {
        var ativo = botao.getAttribute('data-notif-filter') === filtroNotificacoes;
        botao.classList.toggle('ativo', ativo);
        botao.setAttribute('aria-pressed', String(ativo));
      });
      atualizarContadorNotificacoes();
    }

    document.querySelectorAll('[data-notif-filter]').forEach(function (botao) {
      botao.addEventListener('click', function () {
        filtroNotificacoes = botao.getAttribute('data-notif-filter');
        renderizarNotificacoes();
      });
    });
    document.getElementById('notif-marcar-todas').addEventListener('click', async function () {
      try {
        var resposta = await fetch('/api/notificacoes/marcar-todas', { method: 'PUT' });
        var dados = await resposta.json();
        if (!resposta.ok) throw new Error(dados.erro || 'Falha ao atualizar notificações.');
        notifications.forEach(function (notification) { notification.lida = true; });
        renderizarNotificacoes();
      } catch (erro) {
        console.error('Erro ao marcar notificações como lidas:', erro);
        alert(erro.message || 'Não foi possível atualizar as notificações.');
      }
    });
    notificationList.addEventListener('click', async function (event) {
      var link = event.target.closest('a[data-notif-id]');
      if (!link) return;
      var notification = notifications.find(function (item) { return String(item.id) === link.dataset.notifId; });
      if (notification && !notification.lida) {
        event.preventDefault();
        var destino = link.href;
        try {
          var resposta = await fetch('/api/notificacoes/' + encodeURIComponent(notification.id), { method: 'PUT' });
          var dados = await resposta.json();
          if (!resposta.ok) throw new Error(dados.erro || 'Falha ao atualizar a notificação.');
          notification.lida = true;
          renderizarNotificacoes();
          window.location.href = destino;
        } catch (erro) {
          console.error('Erro ao marcar notificação como lida:', erro);
          alert(erro.message || 'Não foi possível atualizar a notificação.');
        }
      }
    });
    btnNotif.addEventListener('click', function (event) {
      event.stopPropagation();
      var aberto = dropNotif.classList.toggle('show');
      btnNotif.setAttribute('aria-expanded', String(aberto));
    });
    try {
      var respostaNotificacoes = await fetch('/api/notificacoes');
      var dadosNotificacoes = await respostaNotificacoes.json();
      if (!respostaNotificacoes.ok) {
        if (respostaNotificacoes.status !== 401) throw new Error(dadosNotificacoes.erro || 'Falha ao carregar notificações.');
      } else if (!Array.isArray(dadosNotificacoes)) {
        throw new Error('O servidor retornou notificações inválidas.');
      } else {
        notifications = dadosNotificacoes;
      }
    } catch (erro) {
      console.error('Erro ao carregar notificações:', erro);
      erroCarregamentoNotificacoes = 'Não foi possível carregar as notificações do banco.';
    }
    renderizarNotificacoes();

    window.setInterval(async function () {
      if (document.hidden) return;
      try {
        var respostaAtualizacao = await fetch('/api/notificacoes');
        var dadosAtualizacao = await respostaAtualizacao.json();
        if (!respostaAtualizacao.ok) {
          if (respostaAtualizacao.status !== 401) {
            throw new Error(dadosAtualizacao.erro || 'Falha ao atualizar notificações.');
          }
          return;
        }
        if (!Array.isArray(dadosAtualizacao)) {
          throw new Error('O servidor retornou notificações inválidas.');
        }
        var estadoAnterior = notifications.map(function (item) {
          return String(item.id) + ':' + String(item.lida);
        }).join('|');
        var estadoAtualizado = dadosAtualizacao.map(function (item) {
          return String(item.id) + ':' + String(item.lida);
        }).join('|');
        if (estadoAtualizado !== estadoAnterior || erroCarregamentoNotificacoes) {
          notifications = dadosAtualizacao;
          erroCarregamentoNotificacoes = '';
          renderizarNotificacoes();
        }
      } catch (erro) {
        console.error('Erro ao atualizar notificações:', erro);
      }
    }, 5000);

    document.addEventListener('click', function (event) {
      if (!dropNotif.contains(event.target) && !btnNotif.contains(event.target)) {
        dropNotif.classList.remove('show');
        btnNotif.setAttribute('aria-expanded', 'false');
      }
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && dropNotif.classList.contains('show')) {
        dropNotif.classList.remove('show');
        btnNotif.setAttribute('aria-expanded', 'false');
        btnNotif.focus();
      }
    });
  }
  
  var btnVoltar = document.getElementById('btn-voltar');
  if (btnVoltar) {
    btnVoltar.addEventListener('click', function () {
      var params = new URLSearchParams(window.location.search);
      var origem = params.get('origem');
      var paginas = {
        index: 'index.html',
        meupet: 'meupet.html',
        matches: 'matches.html',
        chat: 'chat.html'
      };
      window.location.href = paginas[origem] || 'index.html';
    });
  }

  var btnAbrirCadastro = document.getElementById('btn-abrir-cadastro');
  var formularioCadastro = document.getElementById('formulario-cadastro');
  var btnAbrirCadastroOng = document.getElementById('btn-abrir-cadastro-ong');
  var formularioCadastroOng = document.getElementById('formulario-cadastro-ong');
  var dialogTermos = document.getElementById('dialog-termos');

  function definirModoFormulario(formulario, ong, entrando) {
    if (!formulario) return;
    var formularioEnvio = formulario.querySelector('form');
    if (!formularioEnvio) return;

    var camposCadastro = formulario.querySelectorAll(ong ? '[data-ong-registration-only]' : '[data-user-registration-only]');
    camposCadastro.forEach(function (campo) {
      campo.hidden = entrando;
      var entrada = campo.querySelector('input');
      if (entrada) entrada.required = !entrando;
    });

    var consentimento = formulario.querySelector(ong ? '#consentimento-ong' : '.consentimento-lgpd');
    if (consentimento) {
      consentimento.hidden = entrando;
      var aceite = consentimento.querySelector('input[type="checkbox"]');
      if (aceite) aceite.required = !entrando;
    }

    var titulo = document.getElementById(ong ? 'titulo-formulario-ong' : 'titulo-formulario-usuario');
    var texto = document.getElementById(ong ? 'texto-formulario-ong' : 'texto-formulario-usuario');
    var botaoEnviar = formulario.querySelector('button[type="submit"]');
    var botaoAlternar = document.getElementById(ong ? 'btn-alternar-entrar-ong' : 'btn-alternar-entrar');
    var senha = formulario.querySelector('input[name="senha"]');

    formularioEnvio.action = entrando ? '/fazer_login' : '/criar-conta';
    formularioEnvio.method = 'post';
    if (titulo) titulo.textContent = entrando ? (ong ? 'Entrar na conta da ONG' : 'Entrar na sua conta') : (ong ? 'Criar conta de ONG' : 'Criar conta de usuário');
    if (texto && entrando) texto.textContent = 'Informe seu e-mail e sua senha para acessar sua conta.';
    if (texto && !entrando) texto.textContent = ong
      ? 'Os dados da ONG serão enviados para cadastro. A senha será armazenada protegida por hash.'
      : 'Crie uma conta para salvar seus dados no banco. A senha será armazenada protegida por hash.';
    if (botaoEnviar) botaoEnviar.textContent = entrando ? 'Entrar' : (ong ? 'Enviar cadastro para aprovação' : 'Criar conta');
    if (botaoAlternar) botaoAlternar.textContent = entrando ? 'Ainda não tenho conta; cadastrar' : (ong ? 'Já tenho conta de ONG; entrar' : 'Já tenho conta; entrar');
    if (senha) senha.autocomplete = entrando ? 'current-password' : 'new-password';
  }

  if (btnAbrirCadastro && formularioCadastro) {
    btnAbrirCadastro.addEventListener('click', function () {
      formularioCadastro.hidden = false;
      if (formularioCadastroOng) formularioCadastroOng.hidden = true;
      definirModoFormulario(formularioCadastro, false, false);
      if (btnAbrirCadastroOng) btnAbrirCadastroOng.setAttribute('aria-expanded', 'false');
      btnAbrirCadastro.setAttribute('aria-expanded', 'true');
      document.getElementById('cadastro-nome').focus();
      formularioCadastro.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  if (btnAbrirCadastroOng && formularioCadastroOng) {
    btnAbrirCadastroOng.addEventListener('click', function () {
      formularioCadastroOng.hidden = false;
      if (formularioCadastro) formularioCadastro.hidden = true;
      definirModoFormulario(formularioCadastroOng, true, false);
      if (btnAbrirCadastro) btnAbrirCadastro.setAttribute('aria-expanded', 'false');
      btnAbrirCadastroOng.setAttribute('aria-expanded', 'true');
      document.getElementById('ong-nome').focus();
      formularioCadastroOng.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  var btnVoltarOpcoes = document.getElementById('btn-voltar-opcoes');
  if (btnVoltarOpcoes && formularioCadastro) {
    btnVoltarOpcoes.addEventListener('click', function () {
      formularioCadastro.hidden = true;
      if (btnAbrirCadastro) {
        btnAbrirCadastro.setAttribute('aria-expanded', 'false');
        btnAbrirCadastro.focus();
      }
    });
  }

  var btnVoltarOpcoesOng = document.getElementById('btn-voltar-opcoes-ong');
  if (btnVoltarOpcoesOng && formularioCadastroOng) {
    btnVoltarOpcoesOng.addEventListener('click', function () {
      formularioCadastroOng.hidden = true;
      if (btnAbrirCadastroOng) {
        btnAbrirCadastroOng.setAttribute('aria-expanded', 'false');
        btnAbrirCadastroOng.focus();
      }
    });
  }

  var btnAlternarEntrar = document.getElementById('btn-alternar-entrar');
  if (btnAlternarEntrar && formularioCadastro) {
    btnAlternarEntrar.addEventListener('click', function () {
      var formularioEnvio = formularioCadastro.querySelector('form');
      var entrando = formularioEnvio.action.endsWith('/criar-conta');
      definirModoFormulario(formularioCadastro, false, entrando);
      document.getElementById(entrando ? 'cadastro-email' : 'cadastro-nome').focus();
    });
  }

  var btnAlternarEntrarOng = document.getElementById('btn-alternar-entrar-ong');
  if (btnAlternarEntrarOng && formularioCadastroOng) {
    btnAlternarEntrarOng.addEventListener('click', function () {
      var formularioEnvio = formularioCadastroOng.querySelector('form');
      var entrando = formularioEnvio.action.endsWith('/criar-conta');
      definirModoFormulario(formularioCadastroOng, true, entrando);
      document.getElementById(entrando ? 'ong-email' : 'ong-nome').focus();
    });
  }

  var btnAbrirTermos = document.getElementById('btn-abrir-termos');
  var btnAbrirTermosOng = document.getElementById('btn-abrir-termos-ong');
  var btnFecharTermos = document.getElementById('btn-fechar-termos');
  var botaoRetornoTermos = null;
  [btnAbrirTermos, btnAbrirTermosOng].forEach(function (botao) {
    if (botao && dialogTermos) {
      botao.addEventListener('click', function () {
        botaoRetornoTermos = botao;
        dialogTermos.showModal();
      });
    }
  });
  if (btnFecharTermos && dialogTermos) {
    btnFecharTermos.addEventListener('click', function () {
      dialogTermos.close();
      if (botaoRetornoTermos) botaoRetornoTermos.focus();
    });
  }

  var formNovaSenha = document.getElementById('form-nova-senha');
  var avisoLinkRedefinicao = document.getElementById('aviso-link-redefinicao');
  var avisoNovaSenha = document.getElementById('aviso-nova-senha');
  if (formNovaSenha && avisoLinkRedefinicao) {
    var tokenRedefinicao = new URLSearchParams(window.location.search).get('token');
    if (tokenRedefinicao) {
      formNovaSenha.hidden = false;
      avisoLinkRedefinicao.hidden = true;
    }

    var campoNovaSenha = document.getElementById('nova-senha');
    var campoConfirmacaoSenha = document.getElementById('confirmar-nova-senha');
    if (campoConfirmacaoSenha) {
      campoConfirmacaoSenha.addEventListener('input', function () {
        campoConfirmacaoSenha.setCustomValidity('');
      });
    }
    if (formNovaSenha && avisoNovaSenha) {
      formNovaSenha.addEventListener('submit', function (event) {
        event.preventDefault();
        if (campoNovaSenha.value !== campoConfirmacaoSenha.value) {
          campoConfirmacaoSenha.setCustomValidity('As senhas não correspondem.');
          campoConfirmacaoSenha.reportValidity();
          return;
        }
        avisoNovaSenha.textContent = 'O link e a nova senha precisam ser validados pelo servidor. Nenhuma senha foi alterada.';
      });
    }
  }


  /* ============================================================
     03. PÁGINA INDEX (Filtros e Ver Mais consertados)
     ============================================================ */
  var gridAnimais = document.getElementById('grid-animais');

  if (gridAnimais) {
    // PUXA TODOS DO BANCO
    var todosAnimais = db.getAnimais(); 
    
    // AQUI ESTÁ A MÁGICA: Filtra para NÃO mostrar adotados e recuperados no Index
    var animais = todosAnimais.filter(function(a) {
      return a.status === 'desaparecido' || a.status === 'resgatado';
    });

    var filtroAtual = 'todos';
    var buscaAtual = '';
    var visiveis = 8;

    function renderizarCards() {
      var listaFiltrada = animais.slice();

      // 1. Filtro por Busca (Nome)
      if (buscaAtual !== '') {
        listaFiltrada = listaFiltrada.filter(function(a) { 
            return a.nome.toLowerCase().indexOf(buscaAtual) !== -1; 
        });
      }

      // 2. Filtros por Botões
      if (filtroAtual === 'gato' || filtroAtual === 'cachorro') {
        listaFiltrada = listaFiltrada.filter(function(a) { return a.tipo === filtroAtual; });
      } else if (filtroAtual === 'perto') {
        listaFiltrada = listaFiltrada.filter(function(a) { return a.localTexto === 'Todos os Santos' || a.localTexto === 'Meier'; });
      } else if (filtroAtual === 'recente') {
        listaFiltrada = listaFiltrada.filter(function(a) { return a.tempo <= 24; });
      }

      var mostrar = listaFiltrada.slice(0, visiveis);
      gridAnimais.innerHTML = '';

      if (mostrar.length === 0) {
        var mensagemVazia = isVisitor
          ? 'Não há anúncios ativos para exibir no momento.'
          : 'Nenhum animal encontrado.';
        gridAnimais.innerHTML = '<p class="grid-vazio">' + mensagemVazia + '</p>';
        var btnVerMaisVazio = document.getElementById('btn-ver-mais');
        if (btnVerMaisVazio) btnVerMaisVazio.style.display = 'none';
        return;
      }

      mostrar.forEach(function (a) {
        var card = document.createElement('div');
        card.className = 'card';
        
        var statusClass = a.status;
        var statusTexto = a.status.charAt(0).toUpperCase() + a.status.slice(1);
        var iconeTipo   = a.tipo === 'gato' ? 'fa-cat' : 'fa-dog';

        card.innerHTML =
          '<div class="card-foto-wrapper">' +
            '<img src="' + getFoto(a) + '" alt="' + a.nome + '">' +
            '<span class="card-status card-status-' + statusClass + '">' + statusTexto + '</span>' +
          '</div>' +
          '<p class="card-nome">' + a.nome + '</p>' +
          '<p class="card-linha"><i class="fas ' + iconeTipo + '"></i><strong>' + (a.tipo === 'gato' ? 'Gato' : 'Cachorro') + '</strong></p>' +
          '<p class="card-linha"><i class="fas fa-map-marker-alt"></i><span><strong>' + (a.localTexto || 'Não informado') + '</strong></span></p>' +
          '<button class="card-btn' + (a.status !== 'desaparecido' ? ' contato' : '') + '">Ver detalhes</button>';

        if (a.descricaoAnuncio) {
          var descricaoAnuncio = document.createElement('p');
          descricaoAnuncio.className = 'card-anuncio-descricao';
          descricaoAnuncio.textContent = a.descricaoAnuncio;
          card.insertBefore(descricaoAnuncio, card.querySelector('.card-btn'));
        }

        card.addEventListener('click', function () { window.location.href = 'detalhe-animal.html?id=' + a.id + '&origem=index'; });
        gridAnimais.appendChild(card);
      });

      // Lógica do botão Ver Mais
      var btnVerMais = document.getElementById('btn-ver-mais');
      if (btnVerMais) {
        if (visiveis >= listaFiltrada.length) {
          btnVerMais.style.display = 'none';
        } else {
          btnVerMais.style.display = 'inline-flex';
        }
      }
    }

    document.querySelectorAll('.filtro-opcao').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.filtro-opcao').forEach(function (b) { b.classList.remove('ativo'); });
        btn.classList.add('ativo');
        filtroAtual = btn.getAttribute('data-filtro');
        visiveis = 8;
        renderizarCards();
      });
    });

    var inputBusca = document.getElementById('busca-inicio');
    if (inputBusca) {
      inputBusca.addEventListener('input', function () {
        buscaAtual = this.value.toLowerCase().trim();
        visiveis = 8;
        renderizarCards();
      });
    }

    var btnVerMais = document.getElementById('btn-ver-mais');
    if (btnVerMais) {
      btnVerMais.addEventListener('click', function () {
        visiveis += 8;
        renderizarCards();
      });
    }
    
    renderizarCards();

    var msgEl = document.getElementById('mensagem-motivacional');
    if (msgEl) {
      var mensagens = [
        'Ei, não perca a esperança. Muitos animais voltam para casa depois de dias, semanas, até meses. Continue procurando, compartilhando e acreditando.',
        'Cada compartilhamento aumenta as chances de um reencontro. Não desista! tem muita gente boa ajudando a procurar junto com você!',
        'Às vezes o caminho de volta é mais longo do que a gente queria, mas ele existe. Siga divulgando, buscando... Você não está sozinho nessa!',
        'Não importa quantos dias passaram: seu companheiro ainda pode estar por perto. Mantenha esperança, uma hora a notícia boa chega!',
        'A saudade aperta, a gente sabe. Mas enquanto você procura, tem uma rede de pessoas torcendo pelo mesmo final que você: o reencontro. Respira fundo e continua que vai dar certo!'
      ];
      msgEl.textContent = mensagens[Math.floor(Math.random() * mensagens.length)];
    }

    var btnCadastroHero = document.getElementById('btn-cadastro-hero');
    var cadastroOpcoes  = document.getElementById('cadastro-opcoes');
    if (btnCadastroHero && cadastroOpcoes) {
      btnCadastroHero.addEventListener('click', function (e) { e.stopPropagation(); cadastroOpcoes.classList.toggle('show'); });
      document.addEventListener('click', function () { cadastroOpcoes.classList.remove('show'); });
    }
  }


  /* ============================================================
     04. PÁGINA MEU PET
     ============================================================ */
  var petLista = document.getElementById('pet-lista');

  if (petLista) {
    var visaoPet = 'ativos';
    var filtroPet = 'todos';
    var somenteResgatados = false;
    var filtrosAtivos = document.getElementById('pet-filtros-ativos');
    var filtrosEncerrados = document.getElementById('pet-filtros-encerrados');
    var controlesEncerrados = document.getElementById('pet-controles-encerrados');
    var alternadorResgatados = document.getElementById('pet-alternador-resgatados');

    function origemAnuncio(animal) {
      return animal.origemAnuncio || (['resgatado', 'adotado'].indexOf(animal.status) !== -1 ? 'encontrado' : 'desaparecido');
    }

    function criarHistoricoCard(animal) {
      var secao = document.createElement('section');
      secao.className = 'historico-card';
      var detalhes = document.createElement('details');
      var resumo = document.createElement('summary');
      var eventos = Array.isArray(animal.historico) ? animal.historico.slice() : [];
      resumo.textContent = 'Linha do tempo do caso (' + eventos.length + ' eventos)';
      detalhes.appendChild(resumo);

      var linha = document.createElement('ol');
      linha.className = 'historico-linha';
      eventos.forEach(function(evento) {
        var item = document.createElement('li');
        var titulo = document.createElement('strong');
        titulo.textContent = evento.titulo || 'Evento registrado';
        item.appendChild(titulo);
        if (evento.mensagem) {
          var mensagem = document.createElement('p');
          mensagem.textContent = evento.mensagem;
          item.appendChild(mensagem);
        }
        var data = document.createElement('time');
        var criadaEm = evento.criadaEm ? new Date(evento.criadaEm) : null;
        data.textContent = criadaEm && !isNaN(criadaEm.getTime()) ? criadaEm.toLocaleString('pt-BR') : 'Data não registrada';
        item.appendChild(data);
        linha.appendChild(item);
      });
      detalhes.appendChild(linha);
      secao.appendChild(detalhes);

      var linkChat = document.createElement('a');
      linkChat.className = 'pet-btn pet-btn-chat';
      linkChat.href = 'chat.html?animal_id=' + encodeURIComponent(animal.id) + '&origem=meupet&arquivado=1';
      linkChat.innerHTML = '<i class="fas fa-comments" aria-hidden="true"></i> Abrir chat arquivado';
      secao.appendChild(linkChat);
      return secao;
    }

    function renderizarMeuPet() {
      var todosAnimais = db.getAnimais();
      var animaisUsuario = todosAnimais.filter(function(a) { return a.isMeuPet === true; });

      if (visaoPet === 'ativos') {
        animaisUsuario = animaisUsuario.filter(function(a) {
          return ['desaparecido', 'resgatado'].indexOf(a.status) !== -1;
        });
      } else {
        animaisUsuario = animaisUsuario.filter(function(a) {
          return ['recuperado', 'adotado'].indexOf(a.status) !== -1;
        });
        if (somenteResgatados) {
          animaisUsuario = animaisUsuario.filter(function(a) { return origemAnuncio(a) === 'encontrado'; });
        }
      }

      if (filtroPet !== 'todos') {
        animaisUsuario = animaisUsuario.filter(function(a) { return a.status === filtroPet; });
      }

      petLista.innerHTML = '';
      if (animaisUsuario.length === 0) {
        var mensagemVazia = document.createElement('p');
        mensagemVazia.className = 'pet-vazio';
        mensagemVazia.textContent = visaoPet === 'encerrados'
          ? 'Ainda não há anúncios encerrados nesta seleção.'
          : 'Nenhum animal encontrado nesta categoria.';
        petLista.appendChild(mensagemVazia);
        return;
      }

      animaisUsuario.forEach(function (a) {
        var card = document.createElement('div');
        card.className = 'pet-card ' + a.status;
        
        var statusTexto = a.status.charAt(0).toUpperCase() + a.status.slice(1);
        var papelTexto = origemAnuncio(a) === 'encontrado' ? 'Resgatador' : 'Tutor';

        card.innerHTML =
          '<div class="pet-card-foto"><img src="' + getFoto(a) + '" alt="' + a.nome + '"></div>' +
          '<div class="pet-card-info">' +
            '<h2 class="pet-card-nome">' + a.nome + '</h2>' +
            '<span class="pet-status ' + a.status + '">' + statusTexto + '</span>' +
            '<span class="pet-papel">' + papelTexto + '</span>' +
            '<span class="pet-chats" data-chat-animal-id="' + a.id + '"><i class="fas fa-comments"></i> 0 chats</span>' +
          '</div>' +
          '<div class="pet-card-acoes">' +
            '<button class="pet-btn pet-btn-desc" data-id="' + a.id + '">Ver descrição</button>' +
            (visaoPet === 'ativos'
              ? '<button class="pet-btn pet-btn-chat" data-id="' + a.id + '">Acessar chats</button>'
              : '<button class="pet-btn pet-btn-republicar" data-id="' + a.id + '"><i class="fas fa-redo"></i> Republicar</button>') +
            '<button class="pet-btn pet-btn-editar" data-id="' + a.id + '">Editar</button>' +
            '<button class="pet-btn pet-btn-excluir" data-id="' + a.id + '">Excluir</button>' +
          '</div>';

        if (visaoPet === 'ativos') {
          if (a.possuiAnuncio) {
            var acoesStatus = document.createElement('div');
            acoesStatus.className = 'pet-card-acoes-status';
            acoesStatus.innerHTML = origemAnuncio(a) === 'encontrado'
              ? '<button class="btn-acao-status resgatado" data-id="' + a.id + '" data-status="resgatado" title="Marcar como Resgatado"><i class="fas fa-paw"></i></button>' +
                '<button class="btn-acao-status recuperado" data-id="' + a.id + '" data-status="recuperado" title="Marcar como Recuperado"><i class="fas fa-check"></i></button>' +
                '<button class="btn-acao-status adotado" data-id="' + a.id + '" data-status="adotado" title="Marcar como Adotado"><i class="fas fa-home"></i></button>'
              : '<button class="btn-acao-status desaparecido" data-id="' + a.id + '" data-status="desaparecido" title="Reativar anúncio de desaparecimento"><i class="fas fa-times"></i></button>' +
                '<button class="btn-acao-status recuperado" data-id="' + a.id + '" data-status="recuperado" title="Marcar como Recuperado"><i class="fas fa-check"></i></button>';
            card.appendChild(acoesStatus);
          }
        } else {
          card.appendChild(criarHistoricoCard(a));
        }

        petLista.appendChild(card);

        fetch('/api/animais/' + a.id + '/chats')
          .then(function (response) {
            if (!response.ok) throw new Error('Não foi possível carregar a contagem de conversas.');
            return response.json();
          })
          .then(function (dados) {
            var contador = card.querySelector('[data-chat-animal-id="' + a.id + '"]');
            if (contador) contador.innerHTML = '<i class="fas fa-comments"></i> ' + (dados.total || 0) + ' chats';
          })
          .catch(function (erro) {
            console.error('Erro ao carregar a contagem de conversas:', erro);
            var contador = card.querySelector('[data-chat-animal-id="' + a.id + '"]');
            if (contador) contador.textContent = 'Contagem indisponível';
          });
      });
    }

    async function editarAnimal(animalId) {
      var animais = db.getAnimais();
      var animal = animais.find(function(item) { return item.id === animalId; });
      if (!animal) {
        alert('Animal não encontrado.');
        return;
      }

      var nome = prompt('Nome do animal:', animal.nome);
      if (nome === null) return;
      nome = nome.trim();
      if (!nome || nome.length > 100) {
        alert('O nome é obrigatório e deve ter no máximo 100 caracteres.');
        return;
      }

      var descricao = prompt('Descrição do animal:', animal.descricao || '');
      if (descricao === null) return;
      if (descricao.length > 1000) {
        alert('A descrição deve ter no máximo 1000 caracteres.');
        return;
      }

      try {
        var resposta = await fetch('/api/animais/' + encodeURIComponent(animal.id), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nome: nome, descricao: descricao })
        });
        var resultado = await resposta.json();
        if (!resposta.ok) throw new Error(resultado.erro || 'Falha ao atualizar o animal.');
        await db.carregar();
        renderizarMeuPet();
      } catch (erro) {
        console.error('Erro ao editar animal:', erro);
        alert(erro.message || 'Falha ao editar o animal.');
      }
    }

    async function excluirAnimal(animalId) {
      var animais = db.getAnimais();
      var animal = animais.find(function(item) { return item.id === animalId; });
      if (!animal) {
        alert('Animal não encontrado.');
        return;
      }
      if (!confirm('Tem certeza de que deseja excluir ' + animal.nome + '?')) return;

      try {
        var resposta = await fetch('/api/animais/' + encodeURIComponent(animal.id), {
          method: 'DELETE'
        });
        var resultado = await resposta.json();
        if (!resposta.ok) throw new Error(resultado.erro || 'Falha ao excluir o animal.');
        await db.carregar();
        renderizarMeuPet();
      } catch (erro) {
        console.error('Erro ao excluir animal:', erro);
        alert(erro.message || 'Falha ao excluir o animal.');
      }
    }

    renderizarMeuPet();

    document.querySelectorAll('.pet-visao').forEach(function(botao) {
      botao.addEventListener('click', function() {
        visaoPet = botao.getAttribute('data-visao');
        filtroPet = 'todos';
        document.querySelectorAll('.pet-visao').forEach(function(item) {
          var ativo = item === botao;
          item.classList.toggle('ativo', ativo);
          item.setAttribute('aria-pressed', String(ativo));
        });
        filtrosAtivos.hidden = visaoPet !== 'ativos';
        filtrosEncerrados.hidden = visaoPet !== 'encerrados';
        controlesEncerrados.hidden = visaoPet !== 'encerrados';
        document.querySelectorAll('.pet-filtro').forEach(function(item) {
          item.classList.toggle('ativo', item.getAttribute('data-filtro') === 'todos');
        });
        renderizarMeuPet();
      });
    });

    alternadorResgatados.addEventListener('click', function() {
      somenteResgatados = !somenteResgatados;
      alternadorResgatados.setAttribute('aria-pressed', String(somenteResgatados));
      alternadorResgatados.classList.toggle('ativo', somenteResgatados);
      renderizarMeuPet();
    });

    document.querySelectorAll('.pet-filtro').forEach(function(btn) {
      btn.addEventListener('click', function() {
        btn.parentElement.querySelectorAll('.pet-filtro').forEach(function(b) { b.classList.remove('ativo'); });
        this.classList.add('ativo');
        filtroPet = this.getAttribute('data-filtro');
        renderizarMeuPet();
      });
    });

    petLista.addEventListener('click', function(e) {
        var target = e.target;
        var btn = target.closest('button');
        
        if (!btn) return;

        if (btn.classList.contains('pet-btn-desc')) {
            window.location.href = 'detalhe-animal.html?id=' + btn.getAttribute('data-id') + '&origem=meupet';
        }
        if (btn.classList.contains('pet-btn-chat')) {
            window.location.href = 'chat.html?animal_id=' + btn.getAttribute('data-id') + '&origem=meupet';
        }
        if (btn.classList.contains('pet-btn-republicar')) {
            var animal = db.getAnimais().find(function(item) { return item.id === parseInt(btn.getAttribute('data-id'), 10); });
            if (animal) {
              window.location.href = 'cadastraranimal.html?tipo=' + encodeURIComponent(origemAnuncio(animal)) + '&origem=meupet&republicar_id=' + encodeURIComponent(animal.id);
            }
        }
        if (btn.classList.contains('pet-btn-editar')) {
            editarAnimal(parseInt(btn.getAttribute('data-id'), 10));
        }
        if (btn.classList.contains('pet-btn-excluir')) {
            excluirAnimal(parseInt(btn.getAttribute('data-id'), 10));
        }
        if (btn.classList.contains('btn-acao-status')) {
            var id = parseInt(btn.getAttribute('data-id'), 10);
            var novoStatus = btn.getAttribute('data-status');
            db.atualizarStatus(id, novoStatus).then(function() {
              filtroPet = 'todos';
              renderizarMeuPet();
            }).catch(function(erro) {
              console.error('Erro ao atualizar status do animal:', erro);
              alert(erro.message || 'Falha ao atualizar status.');
            });
        }
    });

    var petBtnCad = document.getElementById('pet-btn-cadastrar');
    var petCadOpcoes = document.getElementById('pet-cadastro-opcoes');
    if (petBtnCad && petCadOpcoes) {
      petBtnCad.addEventListener('click', function (e) { e.stopPropagation(); petCadOpcoes.classList.toggle('show'); });
      document.addEventListener('click', function () { petCadOpcoes.classList.remove('show'); });
    }
  }
  /* ============================================================
     CHAT — CONVERSAS PERSISTIDAS NO BANCO
     ============================================================ */

  const contatosEl = document.getElementById('chat-contatos');
  if (contatosEl) {
    const vaziaEl = document.getElementById('chat-vazia');
    const abertaEl = document.getElementById('chat-aberta');
    const mensagensEl = document.getElementById('chat-mensagens');
    const btnMsg = document.getElementById('chat-btn-msg');
    const dropdownEl = document.getElementById('chat-dropdown-msg');
    const buscaChat = document.getElementById('chat-busca');
    const statusChat = document.getElementById('chat-status');
    const paramsChat = new URLSearchParams(window.location.search);
    const animalIdParam = paramsChat.get('animal_id');
    const conversaIdParam = paramsChat.get('chat_id');
    const chatsArquivados = paramsChat.get('arquivado') === '1';
    let conversas = [];
    let conversaAtiva = null;
    let erroConversas = '';

    if (chatsArquivados) {
      const titulo = document.querySelector('.chat-lista-titulo');
      if (titulo) titulo.innerHTML = '<i class="fas fa-archive" aria-hidden="true"></i> Chats arquivados';
    }

    function definirStatus(mensagem, erro) {
      if (!statusChat) return;
      statusChat.textContent = mensagem || '';
      statusChat.hidden = !mensagem;
      statusChat.classList.toggle('chat-status-erro', Boolean(erro));
    }

    function iniciais(nome) {
      return String(nome || '?').trim().split(/\s+/).slice(0, 2).map(function (parte) {
        return parte.charAt(0).toUpperCase();
      }).join('');
    }

    function formatarHora(valor) {
      if (!valor) return '';
      const data = new Date(valor);
      return Number.isNaN(data.getTime())
        ? ''
        : data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    }

    async function respostaJson(url, opcoes) {
      const resposta = await fetch(url, opcoes);
      const dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.erro || 'Não foi possível concluir a operação.');
      return dados;
    }

    function renderizarContatos() {
      contatosEl.innerHTML = '';
      const termo = buscaChat ? buscaChat.value.trim().toLocaleLowerCase('pt-BR') : '';
      const visiveis = conversas.filter(function (conversa) {
        const textoBusca = (conversa.outro_usuario_nome + ' ' + conversa.animal_nome).toLocaleLowerCase('pt-BR');
        return !termo || textoBusca.indexOf(termo) !== -1;
      });

      if (visiveis.length === 0) {
        const vazio = document.createElement('p');
        vazio.className = 'chat-lista-vazia';
        vazio.textContent = erroConversas || (termo
          ? 'Nenhuma conversa encontrada.'
          : (animalIdParam ? 'Ainda não há conversas para este animal.' : 'Você ainda não iniciou nenhuma conversa.'));
        contatosEl.appendChild(vazio);
        return;
      }

      visiveis.forEach(function (conversa) {
        const ehOng = String(conversa.outro_usuario_papel || '').toLocaleLowerCase('pt-BR').indexOf('ong') !== -1;
        const botao = document.createElement('button');
        botao.type = 'button';
        botao.className = 'chat-contato ' + (ehOng ? 'ong' : 'tutor');
        botao.setAttribute('aria-pressed', String(Boolean(conversaAtiva && conversaAtiva.id === conversa.id)));
        botao.classList.toggle('ativo', Boolean(conversaAtiva && conversaAtiva.id === conversa.id));

        const avatar = document.createElement('span');
        avatar.className = 'chat-avatar' + (ehOng ? ' ong' : '');
        avatar.setAttribute('aria-hidden', 'true');
        avatar.textContent = iniciais(conversa.outro_usuario_nome);

        const info = document.createElement('div');
        info.className = 'chat-contato-info';
        const cabecalho = document.createElement('div');
        cabecalho.className = 'chat-contato-cabecalho';
        const nome = document.createElement('span');
        nome.className = 'chat-contato-nome';
        nome.textContent = conversa.outro_usuario_nome;
        const hora = document.createElement('span');
        hora.className = 'chat-contato-hora';
        hora.textContent = formatarHora(conversa.ultima_em);
        cabecalho.appendChild(nome);
        cabecalho.appendChild(hora);

        const previa = document.createElement('span');
        previa.className = 'chat-contato-previa';
        previa.textContent = conversa.ultima_mensagem || ('Sobre: ' + conversa.animal_nome + ' — sem mensagens');
        info.appendChild(cabecalho);
        info.appendChild(previa);
        botao.appendChild(avatar);
        botao.appendChild(info);

        if (conversa.nao_lidas > 0) {
          const naoLidas = document.createElement('span');
          naoLidas.className = 'chat-contato-nao-lidas';
          naoLidas.textContent = String(conversa.nao_lidas);
          naoLidas.setAttribute('aria-label', conversa.nao_lidas + ' mensagens não lidas');
          botao.appendChild(naoLidas);
        }

        botao.addEventListener('click', function () {
          abrirConversa(conversa.id);
        });
        contatosEl.appendChild(botao);
      });
    }

    function renderizarMensagens(dados) {
      mensagensEl.innerHTML = '';
      if (dados.mensagens.length === 0) {
        const vazio = document.createElement('p');
        vazio.className = 'chat-msg-sistema';
        vazio.textContent = 'Esta conversa ainda não tem mensagens.';
        mensagensEl.appendChild(vazio);
      }

      dados.mensagens.forEach(function (mensagem) {
        const balao = document.createElement('div');
        balao.className = 'chat-msg' + (mensagem.minha ? ' minha' : '');
        const texto = document.createElement('p');
        texto.className = 'chat-msg-texto';
        texto.textContent = mensagem.mensagem;
        const hora = document.createElement('time');
        hora.dateTime = mensagem.enviada_em || '';
        hora.textContent = formatarHora(mensagem.enviada_em);
        balao.appendChild(texto);
        balao.appendChild(hora);
        mensagensEl.appendChild(balao);
      });
      mensagensEl.scrollTop = mensagensEl.scrollHeight;
    }

    async function abrirConversa(conversaId) {
      try {
        definirStatus('', false);
        const dados = await respostaJson('/api/conversas/' + encodeURIComponent(conversaId));
        conversaAtiva = dados.conversa;
        const ehOng = String(conversaAtiva.outro_usuario_papel || '').toLocaleLowerCase('pt-BR').indexOf('ong') !== -1;
        vaziaEl.style.display = 'none';
        abertaEl.style.display = 'flex';

        const classe = ehOng ? 'ong' : 'tutor';
        const header = document.getElementById('chat-header');
        header.className = 'chat-conversa-header ' + classe;
        const avatarHeader = document.getElementById('chat-header-foto');
        avatarHeader.className = 'chat-avatar chat-avatar-grande' + (ehOng ? ' ong' : '');
        avatarHeader.textContent = iniciais(conversaAtiva.outro_usuario_nome);
        document.getElementById('chat-header-nome').textContent = conversaAtiva.outro_usuario_nome;
        document.getElementById('chat-header-tipo').textContent = 'Sobre ' + conversaAtiva.animal_nome;
        const footer = document.querySelector('.chat-conversa-footer');
        if (footer) footer.className = 'chat-conversa-footer ' + classe;

        renderizarMensagens(dados);
        renderizarContatos();
      } catch (erro) {
        definirStatus(erro.message || 'Não foi possível abrir esta conversa.', true);
        console.error('Erro ao abrir conversa:', erro);
      }
    }

    async function carregarConversas(abrirSolicitada) {
      const parametros = new URLSearchParams();
      if (animalIdParam !== null) parametros.set('animal_id', animalIdParam);
      const sufixo = parametros.toString() ? '?' + parametros.toString() : '';
      const dados = await respostaJson('/api/conversas' + sufixo);
      if (!Array.isArray(dados.conversas)) throw new Error('O servidor retornou uma lista de conversas inválida.');
      conversas = dados.conversas;
      erroConversas = '';
      definirStatus('', false);
      renderizarContatos();

      if (abrirSolicitada && conversaIdParam !== null) {
        const idSolicitado = Number(conversaIdParam);
        if (!Number.isSafeInteger(idSolicitado) || !conversas.some(function (item) { return Number(item.id) === idSolicitado; })) {
          definirStatus('A conversa solicitada não está disponível nesta conta.', true);
        } else {
          await abrirConversa(idSolicitado);
        }
      } else if (conversaAtiva) {
        await abrirConversa(conversaAtiva.id);
      }
    }

    if (btnMsg && dropdownEl) {
      btnMsg.addEventListener('click', function (event) {
        event.stopPropagation();
        const aberto = dropdownEl.classList.toggle('show');
        btnMsg.setAttribute('aria-expanded', String(aberto));
      });
    }

    document.querySelectorAll('.chat-msg-opcao').forEach(function (opcao) {
      opcao.addEventListener('click', async function () {
        if (!conversaAtiva) {
          definirStatus('Selecione uma conversa antes de enviar uma mensagem.', true);
          return;
        }
        const mensagem = opcao.dataset.mensagem;
        if (!mensagem) {
          definirStatus('Esta mensagem pronta está inválida.', true);
          return;
        }
        opcao.disabled = true;
        try {
          await respostaJson('/api/conversas/' + encodeURIComponent(conversaAtiva.id) + '/mensagens', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mensagem: mensagem })
          });
          definirStatus('', false);
          dropdownEl.classList.remove('show');
          btnMsg.setAttribute('aria-expanded', 'false');
          await abrirConversa(conversaAtiva.id);
          await carregarConversas(false);
        } catch (erro) {
          definirStatus(erro.message || 'Não foi possível enviar a mensagem.', true);
          console.error('Erro ao enviar mensagem pronta:', erro);
        } finally {
          opcao.disabled = false;
        }
      });
    });

    document.addEventListener('click', function (event) {
      if (event.target instanceof Element && !event.target.closest('.chat-dropdown-wrapper') && dropdownEl) {
        dropdownEl.classList.remove('show');
        if (btnMsg) btnMsg.setAttribute('aria-expanded', 'false');
      }
    });

    if (buscaChat) buscaChat.addEventListener('input', renderizarContatos);
    carregarConversas(true).catch(function (erro) {
      erroConversas = 'Não foi possível carregar as conversas do banco.';
      definirStatus(erro.message || erroConversas, true);
      console.error('Erro ao carregar conversas:', erro);
      renderizarContatos();
    });

    window.setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      carregarConversas(false).catch(function (erro) {
        definirStatus(erro.message || 'Não foi possível atualizar as conversas.', true);
        console.error('Erro ao atualizar conversas:', erro);
      });
    }, 5000);
  }

  /* ============================================================
     05. PÁGINA CADASTRAR ANIMAL
     ============================================================ */
  var isPaginaCad = document.body.classList.contains('pagina-cadastro');

  if (isPaginaCad) {
    var params = new URLSearchParams(window.location.search);
    var tipo = params.get('tipo'); 

    var dicasBox = document.getElementById('dicas-foto');
    if (dicasBox) {
      if (tipo === 'encontrado') {
        dicasBox.innerHTML = '<h4><i class="fas fa-camera"></i> Como tirar uma boa foto</h4><ul><li>Tire de frente, com o animal olhando para a câmera</li><li>Use luz natural, evite flash direto</li><li>Fotografe de corpo inteiro e também só do rosto</li><li>Registre manchas e cicatrizes de perto</li><li>Se possível, mostre a coleira se estiver usando</li></ul>';
      } else {
        dicasBox.innerHTML = '<h4><i class="fas fa-images"></i> Quais fotos escolher</h4><ul><li>Prefira fotos recentes, onde ele aparece bem</li><li>Inclua uma de corpo inteiro e uma só do rosto</li><li>Destaque manchas, cicatrizes e cores únicas</li><li>Uma foto com a coleira ajuda na identificação</li><li>Evite fotos escuras ou muito distantes</li></ul>';
      }
    }

    var fotosArray = [null, null, null, null, null];
    var slotAtivo = 0;
    var fotoInput = document.getElementById('foto-input');
    var fotoPrincipalStatus = document.getElementById('foto-principal-status');

    function renderizarPrevisualizacoes() {
      fotosArray.forEach(function(foto, indice) {
        var preview = document.getElementById('preview-' + indice);
        if (!preview) return;
        if (foto) preview.src = foto;
        else preview.removeAttribute('src');
        preview.parentElement.classList.toggle('tem-foto', Boolean(foto));
      });
    }
    renderizarPrevisualizacoes();

    document.querySelectorAll('.foto-slot').forEach(function(slot) {
      slot.addEventListener('click', function() {
        if (!fotoInput) return;
        slotAtivo = parseInt(this.getAttribute('data-slot'));
        fotoInput.click();
      });
    });

    document.querySelectorAll('.foto-definir-principal').forEach(function(botao) {
      botao.addEventListener('click', function(event) {
        event.preventDefault();
        event.stopPropagation();
        var indice = parseInt(botao.getAttribute('data-slot'), 10);
        if (!fotosArray[indice]) return;

        var fotoAtual = fotosArray[0];
        fotosArray[0] = fotosArray[indice];
        fotosArray[indice] = fotoAtual;
        renderizarPrevisualizacoes();
        if (fotoPrincipalStatus) {
          fotoPrincipalStatus.textContent = 'Foto ' + (indice + 1) + ' definida como principal. A pré-visualização foi atualizada.';
        }
      });
    });

    if (fotoInput) {
      fotoInput.addEventListener('change', function(e) {
        var file = e.target.files[0];
        if (!file) return;
        if (file.size > 3 * 1024 * 1024) {
          if (fotoPrincipalStatus) fotoPrincipalStatus.textContent = 'Cada foto deve ter até 3 MB.';
          fotoInput.value = '';
          return;
        }
        if (file.type && file.type.indexOf('image/') !== 0) {
          if (fotoPrincipalStatus) fotoPrincipalStatus.textContent = 'Selecione um arquivo de imagem para a pré-visualização.';
          fotoInput.value = '';
          return;
        }

        var reader = new FileReader();
        reader.onload = function(evt) {
          var conteudoImagem = evt.target && evt.target.result;
          if (typeof conteudoImagem !== 'string') {
            if (fotoPrincipalStatus) fotoPrincipalStatus.textContent = 'Não foi possível carregar essa imagem. Tente outro arquivo.';
            fotoInput.value = '';
            return;
          }
          fotosArray[slotAtivo] = conteudoImagem;
          renderizarPrevisualizacoes();
          if (fotoPrincipalStatus) {
            fotoPrincipalStatus.textContent = slotAtivo === 0
              ? 'Pré-visualização atualizada: esta é a foto principal.'
              : 'Pré-visualização atualizada. Use a estrela da miniatura para defini-la como principal.';
          }
          fotoInput.value = '';
        };
        reader.onerror = function() {
          if (fotoPrincipalStatus) fotoPrincipalStatus.textContent = 'Não foi possível ler essa imagem. Tente outro arquivo.';
          fotoInput.value = '';
        };
        reader.readAsDataURL(file);
      });
    }

    var especieAtual = 'gato'; 
    var btnsEspecie = document.querySelectorAll('.especie-btn');
    var camposGato  = document.getElementById('campos-gato');
    var camposCao   = document.getElementById('campos-cachorro');

    btnsEspecie.forEach(function (btn) {
      btn.addEventListener('click', function () {
        btnsEspecie.forEach(function (b) { b.classList.remove('ativa'); });
        btn.classList.add('ativa');
        especieAtual = btn.getAttribute('data-especie');
        if (especieAtual === 'gato') {
          if(camposGato) camposGato.style.display = 'grid';
          if(camposCao) camposCao.style.display = 'none';
        } else {
          if(camposGato) camposGato.style.display = 'none';
          if(camposCao) camposCao.style.display = 'grid';
        }
      });
    });

    function pegarValorPorLabel(container, textoLabel) {
      if (!container) return '';
      var labels = container.querySelectorAll('label');
      for (var i = 0; i < labels.length; i++) {
        if (labels[i].textContent.trim().indexOf(textoLabel) !== -1) {
          var campoPai = labels[i].closest('.campo');
          if (campoPai) {
             var input = campoPai.querySelector('input[type="text"], input[type="date"], select, textarea');
             if (input) return input.value.trim();
          }
        }
      }
      return '';
    }

    var animalRepublicado = null;
    var idRepublicar = params.get('republicar_id');
    if (idRepublicar) {
      var idAnimalOriginal = parseInt(idRepublicar, 10);
      animalRepublicado = db.getAnimais().find(function(animal) { return animal.id === idAnimalOriginal; });
      if (!animalRepublicado) {
        alert('Não foi possível encontrar o anúncio que você deseja republicar.');
        window.location.href = 'meupet.html';
        return;
      }

      tipo = animalRepublicado.origemAnuncio || tipo;
      especieAtual = animalRepublicado.tipo;
      btnsEspecie.forEach(function(botao) {
        var ativo = botao.getAttribute('data-especie') === especieAtual;
        botao.classList.toggle('ativa', ativo);
      });
      if (especieAtual === 'gato') {
        camposGato.style.display = 'grid';
        camposCao.style.display = 'none';
      } else {
        camposGato.style.display = 'none';
        camposCao.style.display = 'grid';
      }
      document.getElementById('titulo-animal').textContent = animalRepublicado.nome;

      var containerRepublicacao = especieAtual === 'gato' ? camposGato : camposCao;
      containerRepublicacao.querySelectorAll('.campo').forEach(function(bloco) {
        var label = bloco.querySelector('label');
        if (!label) return;
        var nomeCampo = label.textContent.trim();
        var valor = animalRepublicado.detalhes && animalRepublicado.detalhes[nomeCampo];
        if (nomeCampo === 'Nome do Animal') valor = animalRepublicado.nome;
        if (nomeCampo === 'Última Localização Conhecida') valor = animalRepublicado.localTexto;
        if (nomeCampo === 'Cidade') valor = animalRepublicado.cidade;
        if (nomeCampo === 'Estado (UF)') valor = animalRepublicado.estado;
        if (nomeCampo.indexOf('Data de') !== -1) valor = animalRepublicado.dataEvento;
        if (nomeCampo === 'Descrição') valor = animalRepublicado.descricao;
        if (valor === undefined || valor === null || valor === '') return;

        var radios = bloco.querySelectorAll('input[type="radio"]');
        if (radios.length) {
          radios.forEach(function(radio) {
            radio.checked = radio.value.toLowerCase() === String(valor).toLowerCase();
          });
          return;
        }

        var campo = bloco.querySelector('input[type="text"], input[type="date"], select, textarea');
        if (!campo) return;
        if (campo.tagName === 'SELECT') {
          var opcao = Array.prototype.find.call(campo.options, function(item) {
            return item.value === String(valor) || item.textContent.trim() === String(valor);
          });
          if (opcao) campo.value = opcao.value;
        } else {
          campo.value = valor;
        }
      });

      fotosArray = Array.isArray(animalRepublicado.fotosData) ? animalRepublicado.fotosData.slice(0, 5) : [];
      if (fotosArray.length === 0) fotosArray.push(getFoto(animalRepublicado));
      while (fotosArray.length < 5) fotosArray.push(null);
      renderizarPrevisualizacoes();
    }

    var btnSalvar = document.querySelector('.btn-salvar');
    if (btnSalvar) {
      if (animalRepublicado) btnSalvar.innerHTML = '<i class="fas fa-redo"></i> Republicar Anúncio';
      btnSalvar.addEventListener('click', async function () {
        if (btnSalvar.disabled) return;
        if (window.location.protocol === 'file:') {
          alert('Esta página foi aberta como arquivo local. Para cadastrar por esta página e salvar no banco, inicie o servidor do projeto com "python app.py" e acesse http://127.0.0.1:5000/cadastraranimal.html no navegador. O cadastro é feito no site; o Python só recebe os dados e grava no banco.');
          return;
        }
        var containerAtivo = especieAtual === 'gato' ? camposGato : camposCao;
        var nome = pegarValorPorLabel(containerAtivo, 'Nome do Animal');
        if (nome === '') { alert('Por favor, preencha o Nome do Animal.'); return; }

        var local = pegarValorPorLabel(containerAtivo, 'Última Localização');
        var data = pegarValorPorLabel(containerAtivo, 'Data de');
        var cidade = pegarValorPorLabel(containerAtivo, 'Cidade');
        var estado = pegarValorPorLabel(containerAtivo, 'Estado');
        var descricao = pegarValorPorLabel(containerAtivo, 'Descrição');
        if (!cidade || !/^[a-z]{2}$/i.test(estado)) {
          alert('Informe a cidade e a sigla de dois caracteres do estado.');
          return;
        }

        var detalhesExtras = {};
        var blocos = containerAtivo.querySelectorAll('.campo');
        
        blocos.forEach(function(bloco) {
          var label = bloco.querySelector('label');
          if (!label) return;
          var nomeCampo = label.textContent.trim();
          if (nomeCampo === 'Nome do Animal' || nomeCampo === 'Última Localização Conhecida' ||
              nomeCampo === 'Cidade' || nomeCampo === 'Estado (UF)' || nomeCampo === 'Descrição' ||
              nomeCampo.indexOf('Data de') === 0) return;

          var radios = bloco.querySelectorAll('input[type="radio"]');
          if (radios.length > 0) {
            var radioMarcado = bloco.querySelector('input[type="radio"]:checked');
            if(radioMarcado) {
              detalhesExtras[nomeCampo] = radioMarcado.nextElementSibling ? radioMarcado.nextElementSibling.textContent.trim() : radioMarcado.value;
            }
            return;
          }

          var input = bloco.querySelector('input[type="text"], input[type="date"], select, textarea');
          if (input && input.value.trim() !== '') {
            detalhesExtras[nomeCampo] = input.value.trim();
          }
        });

        var fotosFinais = fotosArray.filter(function(f) { return f !== null; });

        var novoAnimal = {
          nome: nome,
          tipo: especieAtual,
          status: (tipo === 'encontrado') ? 'resgatado' : 'desaparecido',
          origemAnuncio: tipo === 'encontrado' ? 'encontrado' : 'desaparecido',
          republicadoDe: animalRepublicado ? animalRepublicado.id : null,
          localTexto: local || 'Não informado',
          cidade: cidade,
          estado: estado.toUpperCase(),
          dataEvento: data || '',
          descricao: descricao || '',
          tempo: 0, 
          detalhes: detalhesExtras,
          fotosData: fotosFinais 
        };

        btnSalvar.disabled = true;
        try {
          var animalSalvo = await db.salvarAnimal(novoAnimal);
          if (!animalSalvo) throw new Error('O servidor não confirmou o salvamento do animal.');
        } catch (erro) {
          console.error('Erro ao salvar o animal:', erro);
          alert('Não foi possível salvar o animal no banco. ' +
            (window.location.protocol === 'file:'
              ? 'Abra o cadastro pelo endereço http://127.0.0.1:5000/cadastraranimal.html.'
              : erro.message));
          btnSalvar.disabled = false;
          return;
        }

        var toast = document.createElement('div');
        toast.className = 'toast-sucesso';
        toast.innerHTML = '<i class="fas fa-check-circle"></i> ' + (animalRepublicado ? 'Anúncio republicado com sucesso!' : 'Animal cadastrado com sucesso!');
        document.body.appendChild(toast);

        setTimeout(function() { toast.classList.add('show'); }, 10);

        setTimeout(function() {
          document.body.classList.add('fade-out'); 
          setTimeout(function() {
            window.location.href = 'matches.html';
          }, 800);
        }, 2000);
      });
    }
  }


  /* ============================================================
     06. PÁGINA DETALHE
     ============================================================ */
  var isDetalhe = document.body.classList.contains('pagina-detalhe');

  if (isDetalhe) {
    var paramsDet = new URLSearchParams(window.location.search);
    var origemDetalhe = paramsDet.get('origem');
    var veioDoMeuPet = origemDetalhe === 'meupet';
    var idDet = parseInt(paramsDet.get('id'), 10);

    var areasDetalhe = document.querySelectorAll('.detalhe-area');
    var paineisDetalhe = {
      info: document.getElementById('painel-info'),
      matches: document.getElementById('painel-matches'),
      chats: document.getElementById('painel-chats')
    };

    function ativarDetalhe(areaNome) {
      areasDetalhe.forEach(function (botao) {
        botao.classList.toggle('ativa', botao.getAttribute('data-area') === areaNome);
      });
      Object.keys(paineisDetalhe).forEach(function (nome) {
        if (paineisDetalhe[nome]) {
          paineisDetalhe[nome].classList.toggle('ativo', nome === areaNome);
        }
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    areasDetalhe.forEach(function (botao) {
      botao.addEventListener('click', function () {
        var area = botao.getAttribute('data-area');
        if (area === 'matches') {
          if (veioDoMeuPet && !isNaN(idDet)) {
            window.location.href = 'matches.html?animal_id=' + encodeURIComponent(idDet);
          }
          return;
        }
        if (area === 'chats') {
          if (veioDoMeuPet && !isNaN(idDet)) {
            window.location.href = 'chat.html?animal_id=' + encodeURIComponent(idDet);
          }
          return;
        }
        ativarDetalhe(area);
      });
    });

    var abaInicialDetalhe = paramsDet.get('aba');
    if (veioDoMeuPet && ['info', 'matches', 'chats'].indexOf(abaInicialDetalhe) !== -1) {
      setTimeout(function () { ativarDetalhe(abaInicialDetalhe); }, 50);
    }
    
    var info = null;

    fetch('/api/animais/' + idDet)
      .then(function (response) {
        if (!response.ok) throw new Error('Animal nao encontrado');
        return response.json();
      })
      .then(function (animal) {
        info = animal;
        if (contatoBtnDetalhe) {
          contatoBtnDetalhe.hidden = Boolean(info.isMeuPet);
          contatoBtnDetalhe.disabled = Boolean(info.isMeuPet);
        }
        preencherDetalhesAnimal(info);
      })
      .catch(function (erro) {
        console.error(erro);
        var contatoStatus = document.getElementById('detalhe-contato-status');
        if (contatoStatus) {
          contatoStatus.textContent = 'Não foi possível carregar os dados deste animal.';
          contatoStatus.hidden = false;
        }
      });

    var contatoBtnDetalhe = document.getElementById('detalhe-contato-btn');
    if (contatoBtnDetalhe) {
      contatoBtnDetalhe.addEventListener('click', async function () {
        if (!info || info.isMeuPet) return;
        var contatoStatus = document.getElementById('detalhe-contato-status');
        contatoBtnDetalhe.disabled = true;
        if (contatoStatus) {
          contatoStatus.textContent = '';
          contatoStatus.hidden = true;
        }
        try {
          var resposta = await fetch('/api/animais/' + encodeURIComponent(info.id) + '/conversa', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({})
          });
          var dados = await resposta.json();
          if (!resposta.ok) throw new Error(dados.erro || 'Não foi possível iniciar a conversa.');
          window.location.href = 'chat.html?chat_id=' + encodeURIComponent(dados.id);
        } catch (erro) {
          if (contatoStatus) {
            contatoStatus.textContent = erro.message || 'Não foi possível iniciar a conversa.';
            contatoStatus.hidden = false;
          }
          console.error('Erro ao iniciar conversa com o responsável:', erro);
        } finally {
          contatoBtnDetalhe.disabled = false;
        }
      });
    }

    function preencherDetalhesAnimal(info) {

    if (info) {
      var descricaoAnuncio = document.getElementById('descricao-anuncio');
      var blocoDescricaoAnuncio = document.getElementById('bloco-descricao-anuncio');
      if (descricaoAnuncio && blocoDescricaoAnuncio && info.descricaoAnuncio) {
        descricaoAnuncio.textContent = info.descricaoAnuncio;
        blocoDescricaoAnuncio.hidden = false;
      }

      var elNome = document.querySelector('.nome-animal-foto');
      if (elNome) elNome.textContent = info.nome;
      
      var elFotoPrincipal = document.querySelector('.foto-principal img');
      if (elFotoPrincipal) elFotoPrincipal.src = getFoto(info);
      
      var miniaturas = document.querySelectorAll('.fotos-mini img');
      if (miniaturas.length > 0) {
        miniaturas.forEach(function(img, index) {
          if (info.fotosData && info.fotosData[index]) {
            img.src = info.fotosData[index];
            img.style.display = 'block';
            img.style.cursor = 'pointer';
            
            img.addEventListener('click', function() {
              if(elFotoPrincipal) elFotoPrincipal.src = this.src;
            });
          } else {
            img.style.display = 'none'; 
          }
        });
      }
      
      document.querySelectorAll('#painel-info .campo').forEach(function (campo) {
        var lbl = campo.querySelector('label');
        if(!lbl) return;
        var nomeLabel = lbl.textContent.trim();
        var inp = campo.querySelector('input, textarea');
        
        if (!inp) return;

        if (nomeLabel === 'Nome do Animal') inp.value = info.nome;
        if (nomeLabel === 'Última Localização Conhecida') inp.value = info.localizacao || 'Não informado';
        if (nomeLabel === 'Descrição') inp.value = info.descricao || 'Sem descrição.';
        if (nomeLabel.indexOf('Data de') !== -1) inp.value = info.data_desaparecimento || '';
        if (nomeLabel === 'Raça') inp.value = info.raca || 'Não informado';
        if (nomeLabel === 'Cor dos Olhos') inp.value = info.cor_olhos || 'Não informado';
        if (nomeLabel === 'Cor Predominante') inp.value = info.cor_principal || 'Não informado';
        if (nomeLabel === 'Cor Secundária') inp.value = info.cor_secundaria || 'Não informado';
        if (nomeLabel === 'Formato da Orelha') inp.value = info.formato_orelha || 'Não informado';
        if (nomeLabel === 'Tamanho do Rabo') inp.value = info.tamanho_rabo || 'Não informado';
        if (nomeLabel === 'Tipo de Pelagem') inp.value = info.tipo_pelagem || 'Não informado';
        if (nomeLabel === 'Porte') inp.value = info.porte || 'Não informado';
        if (nomeLabel === 'É Castrado') inp.value = info.castrado === true ? 'Sim' : 'Não';
        if (nomeLabel === 'Possui Mancha') inp.value = info.possui_marcas === true ? 'Sim' : 'Não';
        if (nomeLabel === 'Parte do Corpo Manchada') inp.value = info.parte_marca || 'Não informado';
        if (nomeLabel === 'Cicatriz') inp.value = info.possui_cicatriz === true ? 'Sim' : 'Não';
        if (nomeLabel === 'Local da Cicatriz') inp.value = info.local_cicatriz || 'Não informado';
      });

    }
  }
  }


  /* ============================================================
     08. PÁGINA MATCHES
     ============================================================ */
  var isMatches = document.body.classList.contains('pagina-matches');
  
  if (isMatches) {
    var paramsMatches = new URLSearchParams(window.location.search);
    var animalAlvoMatch = parseInt(paramsMatches.get('animal_id'), 10);
    var todosAnimais = db.getAnimais();
    var statusAtivo = ['desaparecido', 'resgatado'];
    var meusAnimais = todosAnimais.filter(function(a) {
      return a.isMeuPet === true && statusAtivo.indexOf(a.status) !== -1;
    });
    if (!isNaN(animalAlvoMatch)) {
      meusAnimais = meusAnimais.filter(function(a) {
        return String(a.id) === String(animalAlvoMatch);
      });
    }
    var animaisSemelhantes = todosAnimais.filter(function(a) {
      return a.isMeuPet === false && statusAtivo.indexOf(a.status) !== -1;
    });

    var matchListaPrincipal = document.getElementById('match-lista-principal');
    var mensagemCarinho = document.getElementById('mensagem-carinho-texto');
    var autorMensagemCarinho = document.getElementById('mensagem-carinho-autor');
    if (mensagemCarinho && autorMensagemCarinho) {
      var frasesCarinho = [
        {
          texto: 'A compaixão pelos animais está intimamente ligada à bondade de caráter.',
          autor: 'Charles Darwin'
        },
        {
          texto: 'Em cada caminhada na natureza, recebemos muito mais do que procuramos.',
          autor: 'John Muir'
        },
        { texto: 'Que cada pista aproxime você de um reencontro seguro.', autor: '' },
        { texto: 'Tomara que seu companheiro esteja bem, protegido e recebendo carinho.', autor: '' },
        { texto: 'Torcendo por notícias tranquilizadoras e um reencontro feliz.', autor: '' },
        { texto: 'Que o cuidado e a esperança acompanhem sua busca.', autor: '' },
        { texto: 'Um dia de cada vez: cada gesto ajuda a aproximar você do seu amigo.', autor: '' },
        { texto: 'Que seu amigo esteja seguro e cercado de carinho.', autor: '' },
        { texto: 'Desejo boas notícias e um reencontro cheio de afeto.', autor: '' },
        { texto: 'Que a gentileza acompanhe você e seu companheiro.', autor: '' }
      ];
      var indiceFraseCarinho = Math.floor(Math.random() * frasesCarinho.length);
      var movimentoReduzido = window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      function exibirFraseCarinho() {
        var frase = frasesCarinho[indiceFraseCarinho];
        mensagemCarinho.textContent = frase.texto;
        autorMensagemCarinho.textContent = frase.autor ? '— ' + frase.autor : '';
        autorMensagemCarinho.hidden = !frase.autor;
      }
      exibirFraseCarinho();

      window.setInterval(function () {
        var proximoIndice;
        do {
          proximoIndice = Math.floor(Math.random() * frasesCarinho.length);
        } while (proximoIndice === indiceFraseCarinho);
        indiceFraseCarinho = proximoIndice;

        if (movimentoReduzido) {
          exibirFraseCarinho();
          return;
        }
        mensagemCarinho.classList.add('mensagem-carinho-trocando');
        window.setTimeout(function () {
          exibirFraseCarinho();
          mensagemCarinho.classList.remove('mensagem-carinho-trocando');
        }, 220);
      }, 7000);
    }

    if (meusAnimais.length === 0) {
      matchListaPrincipal.innerHTML = animalAlvoMatch
        ? '<p class="match-vazio" style="text-align:center; margin-top:50px;">Este animal não possui matches disponíveis no momento.</p>'
        : '<p class="match-vazio" style="text-align:center; margin-top:50px;">Você ainda não tem animais cadastrados para buscar matches.</p>';
    } else {
      
      meusAnimais.forEach(function(meuAnimal) {
        var bloco = document.createElement('div');
        bloco.className = 'match-bloco';
        bloco.id = 'match-animal-' + meuAnimal.id;

        var buscarStatus = (meuAnimal.status === 'desaparecido') ? ['resgatado'] : ['desaparecido'];
        var textoInverso = (meuAnimal.status === 'desaparecido') ? 'Resgatados' : 'Desaparecidos';
        var iconeTipo = meuAnimal.tipo === 'gato' ? 'fa-cat' : 'fa-dog';

        var matchesEncontrados = animaisSemelhantes.filter(function(a) {
          return a.tipo === meuAnimal.tipo && buscarStatus.indexOf(a.status) !== -1;
        }).slice(0, 4); // Pega até 4 para não ficar gigante

        var htmlBloco = 
          '<div class="match-meu-animal-header">' +
            '<img src="' + getFoto(meuAnimal) + '" alt="' + meuAnimal.nome + '">' +
            '<div class="match-meu-animal-info">' +
              '<h2>' + meuAnimal.nome + ' <i class="fas ' + iconeTipo + '" style="color:#FBAEC8; font-size:18px;"></i></h2>' +
              '<p>Buscando por animais <strong>' + textoInverso + '</strong> desta espécie</p>' +
            '</div>' +
          '</div>' +
          '<div class="match-titulo-resultados">' +
            '<i class="fas fa-search"></i> Encontramos ' + matchesEncontrados.length + ' semelhantes' + 
          '</div>';

        if (matchesEncontrados.length === 0) {
          htmlBloco += '<p class="match-vazio">Nenhum animal compatível encontrado no sistema.</p>';
        } else {
          htmlBloco += '<div class="match-grade-resultados">';
          matchesEncontrados.forEach(function(match) {
            htmlBloco += 
              '<div class="match-card-resultado" onclick="window.location.href=\'detalhe-animal.html?id=' + match.id + '&origem=matches\'">' +
                '<img src="' + getFoto(match) + '" alt="' + match.nome + '">' +
                '<div class="info">' +
                  '<strong>' + match.nome + '</strong>' +
                  '<span>' + match.localTexto + '</span>' +
                '</div>' +
              '</div>';
          });
          htmlBloco += '</div>';
        }

        bloco.innerHTML = htmlBloco;
        matchListaPrincipal.appendChild(bloco);
      });

      if (!isNaN(animalAlvoMatch)) {
        var blocoAnimalAlvo = document.getElementById('match-animal-' + animalAlvoMatch);
        if (blocoAnimalAlvo) {
          setTimeout(function () {
            blocoAnimalAlvo.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 50);
        }
      }
    }
  }

});
