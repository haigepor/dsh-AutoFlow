/** Locale-owned copy for the GitHub CLI setup page. */
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** Dictionary namespace of the plugin. */
export const NS = 'githubCli'

/** Chinese dictionary and key source. */
export const zh = {
  'status.checking': '正在检查 GitHub CLI…',
  'status.missing': '未安装 GitHub CLI',
  'status.installed': '已安装 GitHub CLI {version}',
  'status.versionUnknown': '已安装 GitHub CLI',
  'status.signedOut': '尚未登录 github.com',
  'status.ready': '已登录 {account}',
  'install': '安装 GitHub CLI',
  'installing': '正在安装…',
  'installHint': '变更请求面板需要 GitHub CLI。安装时可能会打开系统包管理器。',
  'installManual': '此平台没有自动安装命令，请从 GitHub CLI 官方页面安装。',
  'installFailed': '安装失败：{message}',
  'docs': '官方安装说明',
  'signin': '登录 GitHub',
  'signingIn': '正在打开终端…',
  'signinHint': '在打开的终端中完成 GitHub 浏览器授权；完成后这里会自动刷新。',
  'signinOpened': '已打开登录终端',
  'signinFailed': '无法打开终端：{message}',
  'refresh': '重新检查',
  'refreshing': '正在检查…',
  'error': '无法读取 GitHub CLI 状态：{message}',
  'command': '登录命令',
}

/** Every dictionary key. */
export type GitHubCliKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** GitHub CLI setup page copy. */
    githubCli: GitHubCliKey
  }
}

/** English dictionary. */
export const en: Record<GitHubCliKey, string> = {
  'status.checking': 'Checking GitHub CLI…',
  'status.missing': 'GitHub CLI is not installed',
  'status.installed': 'GitHub CLI {version} is installed',
  'status.versionUnknown': 'GitHub CLI is installed',
  'status.signedOut': 'Not signed in to github.com',
  'status.ready': 'Signed in as {account}',
  'install': 'Install GitHub CLI',
  'installing': 'Installing…',
  'installHint': 'The change requests panel needs GitHub CLI. The system package manager may open.',
  'installManual': 'This platform has no automatic install command. Install from the official GitHub CLI page.',
  'installFailed': 'Installation failed: {message}',
  'docs': 'Official installation guide',
  'signin': 'Sign in to GitHub',
  'signingIn': 'Opening terminal…',
  'signinHint': 'Complete the GitHub browser authorization in the terminal that opens; this page refreshes when you return.',
  'signinOpened': 'The sign-in terminal opened',
  'signinFailed': 'Could not open a terminal: {message}',
  'refresh': 'Check again',
  'refreshing': 'Checking…',
  'error': 'Could not read GitHub CLI status: {message}',
  'command': 'Sign-in command',
}

/** Japanese dictionary. */
export const ja: Record<GitHubCliKey, string> = {
  'status.checking': 'GitHub CLI を確認しています…',
  'status.missing': 'GitHub CLI がインストールされていません',
  'status.installed': 'GitHub CLI {version} がインストールされています',
  'status.versionUnknown': 'GitHub CLI がインストールされています',
  'status.signedOut': 'github.com にサインインしていません',
  'status.ready': '{account} でサインイン済み',
  'install': 'GitHub CLI をインストール',
  'installing': 'インストール中…',
  'installHint': '変更リクエストパネルには GitHub CLI が必要です。システムのパッケージマネージャーが開く場合があります。',
  'installManual': 'このプラットフォームには自動インストールコマンドがありません。GitHub CLI の公式ページからインストールしてください。',
  'installFailed': 'インストールに失敗しました：{message}',
  'docs': '公式インストールガイド',
  'signin': 'GitHub にサインイン',
  'signingIn': 'ターミナルを開いています…',
  'signinHint': '開いたターミナルで GitHub のブラウザー認証を完了してください。戻るとこのページが更新されます。',
  'signinOpened': 'サインイン用ターミナルを開きました',
  'signinFailed': 'ターミナルを開けませんでした：{message}',
  'refresh': '再確認',
  'refreshing': '確認中…',
  'error': 'GitHub CLI の状態を読み取れませんでした：{message}',
  'command': 'サインインコマンド',
}

/** Spanish dictionary. */
export const es: Record<GitHubCliKey, string> = {
  'status.checking': 'Comprobando GitHub CLI…',
  'status.missing': 'GitHub CLI no está instalado',
  'status.installed': 'GitHub CLI {version} está instalado',
  'status.versionUnknown': 'GitHub CLI está instalado',
  'status.signedOut': 'Sesión no iniciada en github.com',
  'status.ready': 'Sesión iniciada como {account}',
  'install': 'Instalar GitHub CLI',
  'installing': 'Instalando…',
  'installHint': 'El panel de solicitudes de cambio necesita GitHub CLI. Es posible que se abra el gestor de paquetes del sistema.',
  'installManual': 'Esta plataforma no tiene un comando de instalación automática. Instala desde la página oficial de GitHub CLI.',
  'installFailed': 'La instalación falló: {message}',
  'docs': 'Guía oficial de instalación',
  'signin': 'Iniciar sesión en GitHub',
  'signingIn': 'Abriendo terminal…',
  'signinHint': 'Completa la autorización de GitHub en el terminal que se abre; esta página se actualiza al volver.',
  'signinOpened': 'Se abrió el terminal de inicio de sesión',
  'signinFailed': 'No se pudo abrir un terminal: {message}',
  'refresh': 'Comprobar de nuevo',
  'refreshing': 'Comprobando…',
  'error': 'No se pudo leer el estado de GitHub CLI: {message}',
  'command': 'Comando de inicio de sesión',
}

/** French dictionary. */
export const fr: Record<GitHubCliKey, string> = {
  'status.checking': 'Vérification de GitHub CLI…',
  'status.missing': 'GitHub CLI n’est pas installé',
  'status.installed': 'GitHub CLI {version} est installé',
  'status.versionUnknown': 'GitHub CLI est installé',
  'status.signedOut': 'Non connecté à github.com',
  'status.ready': 'Connecté en tant que {account}',
  'install': 'Installer GitHub CLI',
  'installing': 'Installation…',
  'installHint': 'Le panneau des demandes de modification nécessite GitHub CLI. Le gestionnaire de paquets du système peut s’ouvrir.',
  'installManual': 'Cette plateforme n’a pas de commande d’installation automatique. Installez depuis la page officielle de GitHub CLI.',
  'installFailed': 'Échec de l’installation : {message}',
  'docs': 'Guide d’installation officiel',
  'signin': 'Se connecter à GitHub',
  'signingIn': 'Ouverture du terminal…',
  'signinHint': 'Terminez l’autorisation GitHub dans le terminal qui s’ouvre ; cette page se met à jour au retour.',
  'signinOpened': 'Le terminal de connexion est ouvert',
  'signinFailed': 'Impossible d’ouvrir un terminal : {message}',
  'refresh': 'Vérifier à nouveau',
  'refreshing': 'Vérification…',
  'error': 'Impossible de lire l’état de GitHub CLI : {message}',
  'command': 'Commande de connexion',
}

/** German dictionary. */
export const de: Record<GitHubCliKey, string> = {
  'status.checking': 'GitHub CLI wird geprüft…',
  'status.missing': 'GitHub CLI ist nicht installiert',
  'status.installed': 'GitHub CLI {version} ist installiert',
  'status.versionUnknown': 'GitHub CLI ist installiert',
  'status.signedOut': 'Nicht bei github.com angemeldet',
  'status.ready': 'Angemeldet als {account}',
  'install': 'GitHub CLI installieren',
  'installing': 'Wird installiert…',
  'installHint': 'Das Panel für Änderungsanfragen benötigt GitHub CLI. Möglicherweise öffnet sich der Paketmanager des Systems.',
  'installManual': 'Für diese Plattform gibt es keinen automatischen Installationsbefehl. Installieren Sie GitHub CLI über die offizielle Seite.',
  'installFailed': 'Installation fehlgeschlagen: {message}',
  'docs': 'Offizielle Installationsanleitung',
  'signin': 'Bei GitHub anmelden',
  'signingIn': 'Terminal wird geöffnet…',
  'signinHint': 'Schließen Sie die GitHub-Browser-Autorisierung im geöffneten Terminal ab; diese Seite aktualisiert sich danach.',
  'signinOpened': 'Das Anmelde-Terminal wurde geöffnet',
  'signinFailed': 'Terminal konnte nicht geöffnet werden: {message}',
  'refresh': 'Erneut prüfen',
  'refreshing': 'Wird geprüft…',
  'error': 'GitHub CLI-Status konnte nicht gelesen werden: {message}',
  'command': 'Anmeldebefehl',
}

/** Russian dictionary. */
export const ru: Record<GitHubCliKey, string> = {
  'status.checking': 'Проверка GitHub CLI…',
  'status.missing': 'GitHub CLI не установлен',
  'status.installed': 'GitHub CLI {version} установлен',
  'status.versionUnknown': 'GitHub CLI установлен',
  'status.signedOut': 'Вход в github.com не выполнен',
  'status.ready': 'Вход выполнен как {account}',
  'install': 'Установить GitHub CLI',
  'installing': 'Установка…',
  'installHint': 'Для панели запросов на изменение требуется GitHub CLI. Может открыться системный менеджер пакетов.',
  'installManual': 'Для этой платформы нет команды автоматической установки. Установите GitHub CLI со страницы официальной документации.',
  'installFailed': 'Не удалось установить: {message}',
  'docs': 'Официальное руководство по установке',
  'signin': 'Войти в GitHub',
  'signingIn': 'Открытие терминала…',
  'signinHint': 'Завершите авторизацию GitHub в открывшемся терминале; затем эта страница обновится.',
  'signinOpened': 'Терминал для входа открыт',
  'signinFailed': 'Не удалось открыть терминал: {message}',
  'refresh': 'Проверить снова',
  'refreshing': 'Проверка…',
  'error': 'Не удалось прочитать состояние GitHub CLI: {message}',
  'command': 'Команда входа',
}

/** Portuguese dictionary. */
export const pt: Record<GitHubCliKey, string> = {
  'status.checking': 'A verificar o GitHub CLI…',
  'status.missing': 'O GitHub CLI não está instalado',
  'status.installed': 'O GitHub CLI {version} está instalado',
  'status.versionUnknown': 'O GitHub CLI está instalado',
  'status.signedOut': 'Sessão não iniciada em github.com',
  'status.ready': 'Sessão iniciada como {account}',
  'install': 'Instalar GitHub CLI',
  'installing': 'A instalar…',
  'installHint': 'O painel de pedidos de alteração precisa do GitHub CLI. O gestor de pacotes do sistema pode abrir.',
  'installManual': 'Esta plataforma não tem um comando de instalação automática. Instale a partir da página oficial do GitHub CLI.',
  'installFailed': 'A instalação falhou: {message}',
  'docs': 'Guia oficial de instalação',
  'signin': 'Iniciar sessão no GitHub',
  'signingIn': 'A abrir o terminal…',
  'signinHint': 'Conclua a autorização do GitHub no terminal que abrir; esta página atualiza-se ao voltar.',
  'signinOpened': 'O terminal de início de sessão foi aberto',
  'signinFailed': 'Não foi possível abrir um terminal: {message}',
  'refresh': 'Verificar novamente',
  'refreshing': 'A verificar…',
  'error': 'Não foi possível ler o estado do GitHub CLI: {message}',
  'command': 'Comando de início de sessão',
}
