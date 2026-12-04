import time
import json
from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from composer_client import generate_composer_script

DEFAULT_DEBUGGER_ADDRESS = "127.0.0.1:9222"

class ComposerAutomator:
    def __init__(self, debugger_address=DEFAULT_DEBUGGER_ADDRESS):
        self.debugger_address = debugger_address
        self.driver = None

    def connect(self) -> dict:
        """Connects to the active Chrome/Helium session."""
        try:
            opts = Options()
            opts.add_experimental_option("debuggerAddress", self.debugger_address)
            self.driver = webdriver.Chrome(options=opts)
            return {
                'success': True,
                'message': f"Connected to browser session at {self.debugger_address}",
                'tabs_count': len(self.driver.window_handles)
            }
        except Exception as e:
            return {
                'success': False,
                'error': f"Failed to connect to browser on {self.debugger_address}: {str(e)}",
                'hint': "Make sure Helium or Chrome is launched with --remote-debugging-port=9222"
            }

    def find_or_open_composer_tab(self, composer_url: str) -> str:
        """
        Finds an existing Composer tab for the dealership or navigates to the composer_url.
        Returns the window handle.
        """
        if not self.driver:
            raise RuntimeError("Driver not connected. Call connect() first.")

        target_host = "dealercenter.coxautoinc.com"
        composer_handle = None

        for handle in self.driver.window_handles:
            self.driver.switch_to.window(handle)
            cur_url = self.driver.current_url.lower()
            if target_host in cur_url and "composer" in cur_url:
                composer_handle = handle
                break

        if composer_handle:
            # If target composer_url has specific deeplink, navigate if needed
            if composer_url and composer_url not in self.driver.current_url:
                self.driver.get(composer_url)
                time.sleep(3)
            return composer_handle

        # Otherwise open a new tab
        self.driver.execute_script(f"window.open({json.dumps(composer_url)}, '_blank');")
        time.sleep(2)
        new_handle = self.driver.window_handles[-1]
        self.driver.switch_to.window(new_handle)
        time.sleep(4)
        return new_handle

    def execute_build(self, page_data: dict, log_callback=None) -> dict:
        """
        Executes the human-like page building automation in the active Composer tab.
        """
        conn_res = self.connect()
        if not conn_res['success']:
            return conn_res

        composer_url = page_data.get('composer_url')
        if not composer_url and page_data.get('site_id'):
            site_id = page_data['site_id']
            path = page_data.get('path', '/index.htm')
            from urllib.parse import quote
            encoded_deep = quote(path, safe='')
            composer_url = (
                f"https://{site_id}.website.dealercenter.coxautoinc.com/cc-website/as/"
                f"{site_id}/{site_id}-admin/composer/index?lang=en_US&deeplink={encoded_deep}&format=&__ssuMode=true#website"
            )

        if not composer_url:
            return {'success': False, 'error': "Missing composer_url or site_id in page data"}

        if log_callback:
            log_callback(f"Locating or opening Composer tab: {composer_url[:75]}...")

        handle = self.find_or_open_composer_tab(composer_url)
        self.driver.switch_to.window(handle)

        if log_callback:
            log_callback("Waiting for Composer workspace to become interactive...")
        time.sleep(3)

        # Generate and inject client script
        script = generate_composer_script(page_data)

        if log_callback:
            log_callback("Injecting Human-like Page Creation script into Composer...")

        result = self.driver.execute_script(f"""
            return (async function() {{
                {script}
            }})();
        """)

        return result or {'success': True, 'message': 'Automation script finished'}
