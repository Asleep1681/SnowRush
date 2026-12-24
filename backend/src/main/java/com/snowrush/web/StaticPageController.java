package com.snowrush.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import jakarta.servlet.http.HttpServletRequest;

/**
 * 静态入口：PC 游戏页与手机手柄页。
 * B/C 的构建产物直接放入 resources/static/game/ 与 resources/static/controller/ 即可。
 */
@Controller
public class StaticPageController {

    /** v7 主入口：手机优先的同场联机版；旧 PC 单人版仍保留在 /game/index.html。 */
    @GetMapping({"/", "/arena", "/play"})
    public String game() {
        return "redirect:/game/arena/index.html";
    }

    /** 手机手柄页 */
    @GetMapping("/controller")
    public String controller(HttpServletRequest request) {
        // 必须把 ?code=xxxx 一起带到手机手柄页，否则扫码用户会丢失配对码。
        String query = request.getQueryString();
        return "redirect:/controller/index.html" + (query == null || query.isBlank() ? "" : "?" + query);
    }

    /** 手机首次连接的明文 HTTP 引导页；配对目标放在 #fragment 中，不经过 HTTP 请求日志。 */
    @GetMapping("/controller/setup")
    public String controllerSetup() {
        return "redirect:/controller/setup.html";
    }
}
