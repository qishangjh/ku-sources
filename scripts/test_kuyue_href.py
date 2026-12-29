"""酷阅声明式链路：伪链接过滤与空 tocUrl 回退语义回归测试。"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from validation import kuyue, probe  # noqa: E402
from validation.models import ProbePolicy  # noqa: E402


def make_response(body: str, url: str) -> probe.ProbeResponse:
    return probe.ProbeResponse(
        url=url,
        final_url=url,
        status=200,
        ok=True,
        body=body,
        content_type="text/html; charset=utf-8",
        verdict="valid",
        message_digest="",
        error_kind=None,
        budget_exhausted=False,
    )


class KuyueHrefTest(unittest.TestCase):
    def test_extract_first_href_skips_javascript_pseudo_links(self):
        html = (
            '<a class="icon-back" href="javascript:history.go(-1)">返回</a>'
            '<a class="icon-search" href="javascript:">搜索</a>'
            '<a class="tit" href="/novel/289790.html">我的书</a>'
        )
        # 带 token 选择器命中伪链接时，继续寻找下一个可导航链接
        self.assertEqual(kuyue._extract_first_href(html, 'class.icon-back'), '/novel/289790.html')
        # 无选择器时同样跳过伪链接
        self.assertEqual(kuyue._extract_first_href(html, ''), '/novel/289790.html')
        self.assertEqual(kuyue._extract_first_href(html, 'class.tit'), '/novel/289790.html')

    def test_ancestor_class_book_url_scoped_to_first_list_item(self):
        html = (
            '<a href="//chuangshi.qq.com/">首页</a>'
            '<a href="//chuangshi.qq.com/tab/20001">分类</a>'
            '<ul class="book-box"><li class="book-list"><div class="book-simple">'
            '<a href="//chuangshi.qq.com/detail/44911618" title="书一"><div class="cover w90"></div></a>'
            '<div class="book-head"><a href="//chuangshi.qq.com/detail/44911618"><h4 class="book-title">书一</h4></a></div>'
            '</div></li><li class="book-list"><div class="book-simple">'
            '<a href="//chuangshi.qq.com/detail/61857485"><div class="cover w90"></div></a>'
            '</div></li></ul>'
        )
        book = kuyue.extract_first_book(
            html, 'text/html', 'search',
            {'bookList': '@css:li.book-list', 'bookUrl': '.book-head a@href'},
            'https://chuangshi.qq.com/search/%E6%88%91%E7%9A%84',
        )
        self.assertEqual(book, {'bookUrl': 'https://chuangshi.qq.com/detail/44911618', 'tocUrl': ''})

    def test_extract_first_href_combinator_scoped_to_ancestor(self):
        html = (
            '<a class="logo" href="//www.17k.com/">首页</a>'
            '<dt class="read"><a href="/list/3377676.html" target="_blank">点击阅读</a></dt>'
        )
        self.assertEqual(kuyue._extract_first_href(html, 'dt.read a@href'), '/list/3377676.html')

    def test_chapter_items_skip_pseudo_links_and_apply_replace_regex(self):
        toc_html = (
            '<dl class="Volume"><dt><a class="folding" href="javascript:">- 收起</a></dt>'
            '<dd><a href="/chapter/3377676/45201020.html"><span class="ellipsis">第一章 收吗？</span></a></dd></dl>'
            '<dl class="Volume"><dd><a href="/chapter/3377676/45207087.html"><span class="ellipsis">第二章 银针封穴</span></a></dd></dl>'
        )
        chapters = kuyue.extract_chapter_items(
            toc_html, 'text/html',
            {
                'chapterList': '@css:dl.Volume>dd>a',
                'chapterName': '@css:span.ellipsis@text',
                'chapterUrl': 'href##^/chapter/##//h5.17k.com/chapter/##',
            },
            'https://www.17k.com/list/3377676.html',
        )
        self.assertEqual(chapters[0]['title'], '第一章 收吗？')
        self.assertEqual(chapters[0]['url'], 'https://h5.17k.com/chapter/3377676/45201020.html')
        self.assertEqual(chapters[1]['url'], 'https://h5.17k.com/chapter/3377676/45207087.html')

    def test_json_url_template_interpolation(self):
        body = '{"status":{"code":0},"data":{"lists":[{"id":3377676,"bookName":"我的透视超给力"}]}}'
        book = kuyue.extract_first_book(
            body, 'application/json', 'search',
            {'bookList': '$.data.lists[*]', 'bookUrl': 'https://h5.17k.com/book/{{$.id}}.html'},
            'http://api.17k.com/book/search/list',
        )
        self.assertEqual(book, {'bookUrl': 'https://h5.17k.com/book/3377676.html', 'tocUrl': ''})

    def test_empty_toc_url_falls_back_to_detail_url(self):
        detail_url = 'https://m.xiifan.com/novel/289790.html'
        detail_html = (
            '<a class="icon-back" href="javascript:history.go(-1)">返回</a>'
            '<div class="bookshelf-list"><ul>'
            '<li><a href="/book/289022/4bf75080ba250.html">第1章</a></li>'
            '<li><a href="/book/289022/6f3c48e8f972a.html">第2章</a></li>'
            '</ul></div>'
        )
        chap_html = '<div id="chapterContent">这里是第一章正文内容。</div>'
        pages = [detail_html, detail_html, chap_html]
        sim = kuyue.KuyueChainSimulator(
            ProbePolicy(timeout=10),
            probe.RequestBudget(20),
            probe.RootThrottle(0),
        )
        sim._request = lambda url, *args, **kwargs: make_response(pages.pop(0), url)
        source = {
            'bookSourceUrl': 'https://m.xiifan.com',
            'bookSourceType': 0,
            'ruleBookInfo': {'name': 'class.book-info@tag.h2@text'},
            'ruleToc': {
                'chapterList': 'class.bookshelf-list@tag.li@tag.a',
                'chapterName': 'text',
                'chapterUrl': 'href',
            },
            'ruleContent': {'content': 'id.chapterContent@html'},
        }
        book = {'bookUrl': detail_url, 'tocUrl': ''}
        info, toc, content, _ = sim._check_book(source, {'interval_ms': 0}, book, 'KUYUE_')
        self.assertEqual(book['tocUrl'], detail_url, '空 tocUrl 应按 Legado 语义回退到详情页')
        self.assertEqual(info.status, 'passed')
        self.assertEqual(toc.status, 'passed')
        self.assertEqual(content.status, 'passed')


if __name__ == '__main__':
    unittest.main()
