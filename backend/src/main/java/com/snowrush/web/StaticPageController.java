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

    /** PC 竞速页（HexGL / HexRush 静态构建） */
    @GetMapping("/")
    public String game() {
        return "redirect:/game/index.html";
    }

    /** 手机手柄页 */
    @GetMapping("/controller")
    public String controller(HttpServletRequest request) {
        // 必须把 ?code=xxxx 一起带到手机手柄页，否则扫码用户会丢失配对码。
        String query = request.getQueryString();
        return "redirect:/controller/index.html" + (query == null || query.isBlank() ? "" : "?" + query);
    }
}
