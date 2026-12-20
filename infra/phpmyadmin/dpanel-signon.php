<?php
/**
 * dpanel single sign-on for phpMyAdmin.
 * The panel sends the browser here with a one-time ticket (?t=…, valid ~30 s). The ticket is
 * redeemed with the panel over the stack network (the redeem URL is not reachable from outside),
 * which answers the MariaDB login for this panel account; it is stored in the signon session and
 * phpMyAdmin logs in with it. Without a valid ticket the browser goes back to the panel.
 */
declare(strict_types=1);

function dpanel_back(): void
{
    header('Location: /databases/phpmyadmin');
    exit;
}

$ticket = isset($_GET['t']) ? (string) $_GET['t'] : '';
if (!preg_match('/^[a-f0-9]{64}$/', $ticket)) {
    dpanel_back();
}

$secret = (string) getenv('PANEL_SESSION_SECRET');
if ($secret === '') {
    http_response_code(500);
    echo 'dpanel: PANEL_SESSION_SECRET missing in the phpmyadmin container';
    exit;
}

$ctx = stream_context_create([
    'http' => [
        'method' => 'POST',
        'header' => "Content-Type: application/json\r\n"
            . 'x-dpanel-pma-secret: ' . hash('sha256', 'dpanel-pma:' . $secret) . "\r\n",
        'content' => json_encode(['ticket' => $ticket]),
        'timeout' => 20,
        'ignore_errors' => true,
    ],
]);
$raw = @file_get_contents('http://dpanel:3000/api/internal/pma-redeem', false, $ctx);
$data = is_string($raw) ? json_decode($raw, true) : null;
if (!is_array($data) || empty($data['user']) || !isset($data['password'])) {
    dpanel_back();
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
