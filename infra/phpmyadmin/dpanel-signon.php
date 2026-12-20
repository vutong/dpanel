<?php
/**
 * dpanel single sign-on for phpMyAdmin.
 * The panel sends the browser here with a one-time ticket (?t=…, valid ~30 s). The ticket is
 * redeemed with the panel over the stack network (the redeem URL is not reachable from outside),
 * which answers the MariaDB login for this panel account; it is stored in the signon session and
 * phpMyAdmin logs in with it. Without a valid ticket the browser goes back to the panel, with the
 * reason in ?pma_error= so the panel page can show it.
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

$ticket = isset($_GET['t']) ? (string) $_GET['t'] : '';
if ($ticket === '') {
    // phpMyAdmin sends the browser here when its signon session is missing or expired.
    dpanel_back();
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

// Same session storage as phpMyAdmin itself, or it would not find the signon session.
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
session_regenerate_id(true);
$_SESSION['PMA_single_signon_user'] = (string) $data['user'];
$_SESSION['PMA_single_signon_password'] = (string) $data['password'];
$_SESSION['PMA_single_signon_host'] = 'mariadb';
session_write_close();

header('Location: index.php');
exit;
