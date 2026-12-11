<?php
// ThinkPHP public entry point
declare(strict_types=1);

namespace think;

require __DIR__ . '/../vendor/autoload.php';

$app = new App();
$app->initialize();
$response = $app->http->run();
$response->send();
