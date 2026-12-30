import Phaser from 'phaser';
import { GAME_WIDTH, SCENE_KEYS } from '../config/gameConfig';
import {
  COLORS,
  FONT_FAMILY,
  createTextButton,
  drawPanel,
  drawParchmentBackground,
} from '../ui/theme';

/** V2.0 隐私政策页面，可在启动页和首页随时查看。 */
export class PrivacyScene extends Phaser.Scene {
  constructor() {
    super(SCENE_KEYS.PRIVACY);
  }

  create(): void {
    drawParchmentBackground(this);
    this.cameras.main.fadeIn(180, 249, 239, 217);
    const centerX = GAME_WIDTH / 2;

    this.add
      .text(centerX, 68, '隐私政策与数据说明', {
        fontFamily: FONT_FAMILY,
        fontSize: '46px',
        fontStyle: 'bold',
        color: COLORS.ink,
        stroke: '#fff8e9',
        strokeThickness: 5,
      })
      .setOrigin(0.5);

    drawPanel(this, {
      x: 54,
      y: 130,
      width: 642,
      height: 1000,
      fill: COLORS.card,
      radius: 34,
      alpha: 0.98,
    });

    const privacyText = [
      '一、本地数据',
      '游戏默认将关卡进度、星级、金币、道具、每日任务、成就和设置保存在当前设备本地。即使不登录或不联网，也可以继续游玩。',
      '',
      '二、平台数据',
      '在微信或抖音小游戏环境并启用平台能力时，游戏会通过平台登录取得账号绑定标识，用于读取和同步云存档；同时记录设备标识、云端版本、更新时间、广告次数统计和云同步冲突记录。',
      '',
      '三、广告与排行榜',
      '激励视频仅在失败结算页由玩家主动选择观看，完整观看后才发放 +5 步复活奖励。好友排行榜只使用昵称、头像、累计星数、通关进度和达到时间，不展示单局原始分数或身份信息。',
      '',
      '四、数据用途与保存',
      '上述数据仅用于存档恢复、跨设备同步、广告统计、好友排行榜、故障排查和内容体验优化，不用于真实货币支付、博彩或抽卡。',
      '',
      '五、未成年人保护',
      '未成年人应在监护人指导下使用本游戏。平台能力、广告和隐私设置应同时遵守适用法律法规及发布平台规则。',
      '',
      '六、历史内容说明',
      '人物知识卡区分史实与演义内容，并标注来源；历史叙述以尊重事实和传播优秀传统文化为原则。',
    ].join('\n');

    this.add
      .text(centerX, 168, privacyText, {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        color: COLORS.ink,
        lineSpacing: 8,
        wordWrap: { width: 566 },
        align: 'left',
      })
      .setOrigin(0.5, 0);

    createTextButton(this, {
      x: centerX,
      y: 1190,
      width: 390,
      height: 92,
      label: '返回',
      fontSize: 32,
      onClick: () => this.scene.start(SCENE_KEYS.HOME),
    });

    this.add
      .text(centerX, 1270, 'V2.0 平台版 · 数据最小化原则', {
        fontFamily: FONT_FAMILY,
        fontSize: '20px',
        color: COLORS.inkMuted,
      })
      .setOrigin(0.5)
      .setAlpha(0.7);
  }
}
