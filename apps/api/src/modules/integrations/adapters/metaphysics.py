from ..schemas import IntegrationCapability, IntegrationConnector


connector = IntegrationConnector(
    adapter_id="metaphysics",
    display_name="命运 · 观象",
    transport="cli",
    execution="local_cli",
    official_source="https://blog.sunworld.site/tools/metaphysics",
    capabilities=[
        IntegrationCapability(
            id=capability_id,
            description=description,
            effect="read",
            required_fields=required,
            confirmation="never",
        )
        for capability_id, description, required in [
            ("bazi.calculate", "根据出生日期和时区计算四柱与候选盘。", ["date", "timezone"]),
            ("study.calculate", "根据出生资料或手工四柱研读十神与干支关系。", []),
            ("cycles.calculate", "根据出生资料或手工四柱计算指定流年的岁运关系。", ["year"]),
            ("daily.calculate", "根据日期、时区和选填个人资料计算日辰参考。", ["date", "timezone"]),
            ("palm.calculate", "整理手别与已观察到的掌纹。", ["hand", "lines"]),
            ("fengshui.calculate", "按测量方位和室内观察生成文化说明。", []),
            ("iching.calculate", "根据自下而上的六爻计算本卦、变卦与动爻。", ["lines"]),
            ("route.calculate", "根据请求中的关键词匹配研习模块。", ["request"]),
        ]
    ],
)
