// 웹 앱과 같은 순수 로직(../src/core: 데이터 모델·검색·USN 동기화·서버 API)을 그대로 가져다 쓴다.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const root = path.resolve(__dirname, '..');
const config = getDefaultConfig(__dirname);

config.watchFolders = [path.join(root, 'src', 'core')];
// ../src/core 가 부르는 패키지(spark-md5 등)도 이 앱의 node_modules에서 찾는다(저장소 루트에 npm install이 없어도 됨)
config.resolver.nodeModulesPaths = [path.join(__dirname, 'node_modules')];
config.resolver.extraNodeModules = { '@core': path.join(root, 'src', 'core') };
config.resolver.blockList = [/src\/core\/.*\.test\.ts$/];

module.exports = config;
