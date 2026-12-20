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
 */
declare(strict_types=1);

function dpanel_back(string $error = ''): void
{
    $url = '/databases/phpmyadmin';
    if ($error !== '') {
        $url .= '?pma_error=' . rawurlencode(substr($error, 0, 200));
    }
    header('Location: ' . $url);
    exit;
}

/** Open the signon session with the same storage as phpMyAdmin, or it would not find it. */
function dpanel_session_start(): void
{
    $cfg = [];
    foreach (['/etc/phpmyadmin/config.inc.php', __DIR__ . '/config.inc.php'] as $file) {
        if (is_file($file)) {
            @include $file;
            break;
        }
    }
    if (!empty($cfg['SessionSavePath'])) {
        session_save_path((string) $cfg['SessionSavePath']);
    }
    session_set_cookie_params(['path' => '/', 'httponly' => true, 'samesite' => 'Lax']);
    session_name('DPanelSignon');
    session_start();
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

$secret = (string) getenv('PANEL_SESSION_SECRET');
if ($secret === '') {
    dpanel_back('PANEL_SESSION_SECRET is missing in the phpmyadmin container');
}

$ctx = stream_context_create([
    'http' => [
        'method' => 'POST',
        'header' => "Content-Type: application/json\r\n"
            . 'x-dpanel-pma-secret: ' . hash('sha256', 'dpanel-pma:' . $secret) . "\r\n",
        'content' => json_encode(['ticket' => $ticket]),
        'timeout' => 60,
        'ignore_errors' => true,
    ],
]);
$raw = @file_get_contents('http://dpanel:3000/api/internal/pma-redeem', false, $ctx);
if (!is_string($raw)) {
    dpanel_back('phpMyAdmin could not reach the panel');
}
$data = json_decode($raw, true);
if (!is_array($data) || empty($data['user']) || !isset($data['password'])) {
    $msg = is_array($data) ? (string) ($data['statusMessage'] ?? $data['message'] ?? '') : '';
    dpanel_back($msg !== '' ? $msg : 'Sign-in was refused by the panel');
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
