<?php
/**
 * dpanel single sign-on for phpMyAdmin.
 * The panel sends the browser here with a one-time ticket (?t=…, valid ~30 s). The ticket is
 * redeemed with the panel over the stack network (the redeem URL is not reachable from outside),
 * which answers the MariaDB login for this panel account; it is stored in the signon session and
 * phpMyAdmin logs in with it. Without a valid ticket the browser goes back to the panel, with the
 * reason in ?pma_error= so the panel page can show it.
 *
 * phpMyAdmin also sends the browser here (no ticket) when the MariaDB login failed: the reason is
 * then in the signon session (PMA_single_signon_error_message).
 *
 * Notes for the official phpmyadmin image: allow_url_fopen is Off (no file_get_contents on URLs —
 * curl or a plain socket is used), session.use_strict_mode is On. phpMyAdmin's config.inc.php is
 * never included here (it is not meant to run outside phpMyAdmin); its SessionSavePath, if any, is
 * read as text so this page and phpMyAdmin use the same session storage.
 */
declare(strict_types=1);

const DPANEL_REDEEM_HOST = 'dpanel';
const DPANEL_REDEEM_PORT = 3000;
const DPANEL_REDEEM_PATH = '/api/internal/pma-redeem';

function dpanel_back(string $error = ''): void
{
    $url = '/databases/phpmyadmin';
    if ($error !== '') {
        $url .= '?pma_error=' . rawurlencode(substr($error, 0, 200));
    }
    header('Location: ' . $url);
    exit;
}

function dpanel_env(string $name): string
{
    $v = getenv($name);
    if (is_string($v) && $v !== '') {
        return $v;
    }
    foreach ([$_ENV, $_SERVER] as $src) {
        if (isset($src[$name]) && is_string($src[$name]) && $src[$name] !== '') {
            return $src[$name];
        }
    }
    return '';
}

/** SessionSavePath from phpMyAdmin's config files, read as text (empty = PHP default). */
function dpanel_pma_session_path(): string
{
    $files = ['/etc/phpmyadmin/config.user.inc.php', '/etc/phpmyadmin/config.inc.php', __DIR__ . '/config.inc.php'];
    foreach ($files as $file) {
        $src = is_file($file) ? (string) @file_get_contents($file) : '';
        if ($src !== '' && preg_match('/\[\s*[\'"]SessionSavePath[\'"]\s*\]\s*=\s*[\'"]([^\'"]+)[\'"]/', $src, $m)) {
            return $m[1];
        }
    }
    return '';
}

/** Open the signon session with the same storage as phpMyAdmin, or it would not find it. */
function dpanel_session_start(): void
{
    $path = dpanel_pma_session_path();
    if ($path !== '' && is_dir($path)) {
        session_save_path($path);
    }
    session_set_cookie_params(['path' => '/', 'httponly' => true, 'samesite' => 'Lax']);
    session_name('DPanelSignon');
    session_start();
}

/**
 * POST JSON to the panel inside the stack network. Returns [httpStatus, body] or null when the
 * panel could not be reached.
 */
function dpanel_post_json(string $body, string $secretHeader): ?array
{
    $headers = ['Content-Type: application/json', 'x-dpanel-pma-secret: ' . $secretHeader];
    if (function_exists('curl_init')) {
        $ch = curl_init('http://' . DPANEL_REDEEM_HOST . ':' . DPANEL_REDEEM_PORT . DPANEL_REDEEM_PATH);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => 90,
        ]);
        $out = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        return is_string($out) ? [$status, $out] : null;
    }

    // Plain socket: works with allow_url_fopen = Off and without the curl extension.
    $fp = @fsockopen(DPANEL_REDEEM_HOST, DPANEL_REDEEM_PORT, $errno, $errstr, 5);
    if (!$fp) {
        return null;
    }
    stream_set_timeout($fp, 90);
    $req = 'POST ' . DPANEL_REDEEM_PATH . " HTTP/1.0\r\n"
        . 'Host: ' . DPANEL_REDEEM_HOST . "\r\n"
        . implode("\r\n", $headers) . "\r\n"
        . 'Content-Length: ' . strlen($body) . "\r\n"
        . "Connection: close\r\n\r\n"
        . $body;
    fwrite($fp, $req);
    $raw = stream_get_contents($fp);
    fclose($fp);
    if (!is_string($raw) || $raw === '') {
        return null;
    }
    $parts = explode("\r\n\r\n", $raw, 2);
    $status = preg_match('#^HTTP/\S+\s+(\d{3})#', $parts[0], $m) ? (int) $m[1] : 0;
    return [$status, $parts[1] ?? ''];
}

$ticket = isset($_GET['t']) ? (string) $_GET['t'] : '';
if ($ticket === '') {
    $error = '';
    if (isset($_COOKIE['DPanelSignon'])) {
        dpanel_session_start();
        if (!empty($_SESSION['PMA_single_signon_error_message'])) {
            $error = 'MariaDB login failed for ' . (string) ($_SESSION['PMA_single_signon_user'] ?? '?')
                . ': ' . strip_tags((string) $_SESSION['PMA_single_signon_error_message']);
        }
        // Never reuse a login phpMyAdmin rejected or logged out of.
        $_SESSION = [];
        session_destroy();
    }
    dpanel_back($error);
}
if (!preg_match('/^[a-f0-9]{64}$/', $ticket)) {
    dpanel_back('Invalid sign-in link');
}

$secret = dpanel_env('PANEL_SESSION_SECRET');
if ($secret === '') {
    dpanel_back('PANEL_SESSION_SECRET is missing in the phpmyadmin container');
}

$res = dpanel_post_json((string) json_encode(['ticket' => $ticket]), hash('sha256', 'dpanel-pma:' . $secret));
if ($res === null) {
    dpanel_back('phpMyAdmin could not reach the panel (http://dpanel:3000)');
}
[$status, $raw] = $res;
$data = json_decode($raw, true);
if (!is_array($data) || empty($data['user']) || !isset($data['password'])) {
    $msg = is_array($data) ? (string) ($data['statusMessage'] ?? $data['message'] ?? '') : '';
    if ($status === 401 && $msg === 'Unauthorized') {
        $msg = 'PANEL_SESSION_SECRET differs between the panel and phpmyadmin containers';
    }
    dpanel_back($msg !== '' ? $msg : 'Sign-in was refused by the panel (HTTP ' . $status . ')');
}

dpanel_session_start();
session_regenerate_id(true);
$_SESSION = [];
$_SESSION['PMA_single_signon_user'] = (string) $data['user'];
$_SESSION['PMA_single_signon_password'] = (string) $data['password'];
$_SESSION['PMA_single_signon_host'] = 'mariadb';
session_write_close();

header('Location: index.php');
exit;
