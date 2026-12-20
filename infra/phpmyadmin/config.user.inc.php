<?php
/**
 * dpanel: phpMyAdmin logs in through the panel (single sign-on), never with a stored root login.
 * The panel gives each panel user a MariaDB account limited to the databases of their sites
 * (db-scoped-account.sh); owner / admin get root. See dpanel-signon.php.
 */
$i = 1;
$cfg['Servers'][$i]['auth_type'] = 'signon';
$cfg['Servers'][$i]['SignonSession'] = 'DPanelSignon';
$cfg['Servers'][$i]['SignonURL'] = 'dpanel-signon.php';
$cfg['Servers'][$i]['LogoutURL'] = '/databases/phpmyadmin';
$cfg['Servers'][$i]['host'] = 'mariadb';
$cfg['Servers'][$i]['AllowRoot'] = true;
